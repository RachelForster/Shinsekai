# Bridge 传输层、桌面壳与远程访问设计

> **状态**：生效（现行设计基准）
> **对应源码目录**：`frontend_bridge.py`、`mobile_bridge.py`、`webui_react.py`、`frontend_bridge_core/`、`frontend/src-tauri/src/`（含 `runtime/`、`project_root/`、`p2p/`）、`application/remote/`、`application/chat/host/`
> **单一事实源（SSOT）**：
> - HTTP 路由注册与分发：`frontend_bridge_core/routes/router.py` 与 `routes/api.py`（25 组领域路由）
> - 媒体与资源 URL 构造及白名单授权：`frontend_bridge_core/resource_urls.py`、`media_paths.py`、`routes/file_transport.py`
> - 受管 Python 运行时清单：`frontend/src-tauri/runtime_manifest.json`
> - P2P 线协议、配对 URI 与错误码：`frontend/src-tauri/src/p2p/{mod.rs,protocol.rs,pairing.rs}`、`config/models/remote_access.py`、`application/remote/`
> **关联架构守卫测试**：
> - `test/unit/architecture/test_import_boundaries.py`
> - `test/unit/architecture/test_bridge_resource_boundaries.py`
> - `test/unit/architecture/test_i18n_boundaries.py`
> - `test/unit/architecture/test_remote_error_i18n_contract.py`
> - `test/unit/architecture/test_mobile_boundary.py`
> - `frontend/src-tauri/src/p2p/` 内置 Cargo 单元测试

---

## 1. 核心职责与非目标（Non-goals）

### 核心职责

1. **HTTP / WebSocket 传输与鉴权边界（`frontend_bridge_core/`）**：将前端与插件请求解码、鉴权、参数校验后分发至 `application/` 用例，承载聊天流 WebSocket 广播、媒体文件 Range 传输与安全路径白名单守卫。
2. **桌面与移动端宿主容器（`frontend/src-tauri/src/`）**：管理受管 Python 运行环境探测与修复、拉起并守护 `frontend_bridge.py` 子进程、提供 `shinsekai://` 本地前端热更新协议、系统托盘与后台提醒轮询、无边框窗口控制、官方自动更新以及 Iroh P2P QUIC 端点。
3. **安全跨网与局域网远程伴聊（`application/remote/` + `src-tauri/src/p2p/` + `transport/mobile_access.py`）**：通过一次性配对二维码建立端到端认证会话，将桌面本地 HTTP/WS 能力安全代理到移动端，同时确保桌面主令牌（Master Bridge Token）与 `/api/remote*` 管理面绝不暴露给远端设备。

### 非目标（Non-goals）

- **`frontend_bridge_core/` 不承载业务逻辑与重型 I/O**：严禁导入 `ai`、`core`、`plugin_system`、`subprocess`、`tarfile`、`zipfile`；资源 CRUD、打包解压、下载与编排必须委托 `application/` 用例。
- **`application/` 不感知传输协议**：严禁在 `application/` 中导入 `http`/`socket`/`websocket`/`websockets` 或拼接 `/api/...` 路径，也不得将 `cmdId`/`cmd.ack` 协议细节泄漏到应用层。
- **Tauri Rust 壳不复写业务状态机**：Rust 层专注原生系统集成、进程生命周期与 QUIC 字节流代理；业务配置、已配对设备清单与校验规则仍归 Python `application/remote/` 与 `core/storage/` 管理。

---

## 2. 总体拓扑与信任边界

```mermaid
flowchart LR
    subgraph PC["桌面端主机 (Desktop Tauri / Web Bridge)"]
        Tauri["Tauri Rust 壳\n(JobObject / Tray / Updater)"]
        PyBridge["frontend_bridge_core\nHTTP :P + Chat WS :P+1"]
        ChatProc["main.py 聊天子进程\nWS role=producer"]
        P2pHost["Rust P2pHost\nALPN /shinsekai/p2p/1"]
        LanSrv["MobileAccessTransport\n临时 0.0.0.0 HTTP/WS"]
    end

    subgraph NET["网络传输"]
        Relay["Iroh Relay / 直连 QUIC\n(Ed25519 双向认证)"]
        LanNet["局域网直连"]
    end

    subgraph MOB["移动端 / 远端浏览器"]
        P2pClient["Rust P2pClient + LocalProxy\n127.0.0.1:ephemeral (本地独立 Token)"]
        MobUI["React Frontend\ncreateHttpPlatform()"]
    end

    Tauri -- "启动 & /api/health 探活" --> PyBridge
    PyBridge -- "spawn & producer token" --> ChatProc
    P2pHost -- "127.0.0.1 注入桌面 Master Token\n拦截 /api/remote* + 清洗响应 Token" --> PyBridge
    P2pHost <--> Relay <--> P2pClient
    P2pClient --> MobUI
    LanSrv <--> LanNet <--> MobUI
```

---

## 3. Bridge 传输层架构（`frontend_bridge_core/`）

### 3.1 启动与生命周期（`server.py`、`mobile_server.py`、`watchdog.py`）

- **桌面 / Web 入口（`frontend_bridge.py` -> `server.py:run()`）**：
  1. 安装进程信号与父进程看门狗（`watchdog.py` 每 250ms 监测 `--parent-pid`，Windows 用 `WaitForSingleObject`，POSIX 用 `os.getppid()`/`os.kill(pid, 0)`；父壳失联时有序停机并退出）。
  2. 调用 `application/runtime/bridge_lifecycle.py:prepare_bridge_application()` 初始化 `AppStores` 与 `BridgeState`。
  3. 启动 `ChatStreamService(host, bridge_port, auth_token)`（默认绑定 `bridge_port + 1`，占用时退回随机端口）并绑定 `MobileAccessTransport`（默认偏好 `port + 2`）。
  4. 启动 `BridgeThreadingHTTPServer`（`FrontendBridgeHandler` 聚合 25 组声明式 `Router` 路由），随后在后台线程加载插件并启动常驻 Agent 运行时。
- **Android 内嵌入口（`mobile_bridge.py` -> `mobile_server.py:start_embedded_bridge()`）**：
  - 绑定 `127.0.0.1:0`（随机环回端口），启动 `ChatStreamService`，跳过桌面插件加载，并将聊天启动器替换为 `frontend_bridge_core/transport/in_process_chat.py`（在守护线程 `shinsekai-mobile-chat` 中运行 `StreamingChatSession`，以 `InProcessChatHandle` 满足 `ChildProcess` 端口），从而在无子进程派生的移动端复用完整 Bridge HTTP/WS 协议。

### 3.2 四级鉴权与最小权限隔离（`routes/http_auth.py`、`plugin_auth.py`、`security.py`）

| 鉴权上下文 | 凭证载体 | 适用范围 | 安全边界 |
| --- | --- | --- | --- |
| **Origin 校验** | `Origin` 请求头 | 所有跨域/WebView 请求 | 仅放行本地 `shinsekai://`、`tauri://`、本机环回 `http(s)` 或与 `Host` 同源的请求。 |
| **Master Bridge Token** | `X-Shinsekai-Bridge-Token` / `Authorization: Bearer` / Query `shinsekai_bridge_token` / Cookie | 宿主前端全部写操作、媒体读取、敏感配置与管理接口 | 恒定时间比对（`hmac.compare_digest`）；非环回地址访问 `/api/`、`/assets/`、`/data/` 时强制要求。 |
| **Scoped Plugin Token** | `shp1.<b64_plugin_id>.<hmac_sha256>`（或路径隔离 `HttpOnly; SameSite=Strict` Cookie `/api/plugins/<id>/`） | 插件 iframe 与插件前端扩展 | 使用域分离 HMAC 密钥签发；强制白名单路由校验（`is_plugin_route_allowed`：放行安全只读、`/assets/*`、`/api/tasks/<id>`、宿主 AI 网关 `/api/ai/*`、`/api/chat/behavior-command` 及插件自身端点），明确拒绝 `/data/*`、配置与远程管理面。 |
| **Agent Delegation Token** | `X-Shinsekai-Agent-Delegation` | 仅 `/api/agent/delegations*` | 仅接受本机桌面环回调用；与 Master Token 互不通用。 |
| **Desktop-Local Admin** | Master Token + 本机环回 + 非 `mobile_access` 服务 | `/api/remote*`（8 个远程访问管理端点） | 即使远端持有会话也无法远程篡改配对列表或远程配置。 |

### 3.3 媒体与静态资源白名单授权（`resource_urls.py`、`media_paths.py`、`routes/file_transport.py`）

- **唯一 URL 构造器**：`BridgeResourceUrls`（`media_url`、`avatar_url`）在 Bridge 与聊天子进程间统一生成带令牌的资源 URL，并自动登记允许访问的外部路径。
- **双通道路径校验（`FileTransport.resolve_media_path`）**：
  - **项目内相对路径**：经 `sdk.host.path_utils.safe_project_path` 阻止穿越，校验扩展名属于 `READABLE_MEDIA_SUFFIXES` 且为常规文件（`S_ISREG`）。
  - **项目外绝对路径**：拒绝 Windows UNC（`\\`）、设备前缀（`\\.\`、`\\?\`）与 NTFS ADS（`:`），并要求恒定时间命中**已批准集合**（配置中登记的外部媒体路径 ∪ `ChatStreamService` 有界 LRU=2048 的事件批准集合）。
- **大文件与流式支持**：完整实现 HTTP `Range`（`206 Partial Content` / `416`）、安全 `Content-Disposition`、批量缩略图（`/api/media/thumbnail`）、能力令牌校验的历史文件下载（`/api/chat/history-file`）及回放语音服务。

### 3.4 实时聊天流 WebSocket 与渲染器所有权（`chat_stream*.py`）

`ChatStreamService` 在独立 asyncio 线程（`shinsekai-chat-stream`）运行原生 RFC 6455 服务，按角色隔离两端连接：

```mermaid
sequenceDiagram
    participant Producer as main.py (role=producer)
    participant Stream as ChatStreamService (WS :P+1)
    participant Owner as Desktop Viewer (rendererId=A)
    participant Other as Mobile Viewer (rendererId=B)

    Producer->>Stream: JSON 事件 (tts.play / dialog.* / ...)
    Stream->>Stream: 递增 seq + 批准外部媒体 URL + 折叠进 snapshot
    Stream->>Stream: select_renderer_locked() 指定 playback owner=A
    Stream-->>Owner: 广播事件 (含 seq, activePlayback.rendererId=A)
    Stream-->>Other: 广播事件 (仅展示字幕/画面, 不抢播音频)
    Owner->>Stream: cmd: audio-playback-signal (finished/interrupted)
    Stream->>Stream: stopped_playbacks(cap=64) 去重校验
    Stream->>Producer: 转发确认回执触发播放结算
    Note over Owner,Other: 若 A 断连，detach_connection_locked() 自动改派 B 为新 owner 并补发 snapshot
```

- **渲染器所有权与平滑接管（`chat_stream_ownership.py`）**：
  - 优先选择桌面本地已连接 Viewer（按最早 `connected_at`），无 WS 连接时退回 4.0s 租约的轮询渲染器（`POLLING_RENDERER_LEASE_SECONDS`）。
  - 通过 `stopped_playbacks`（有序字典，上限 64）与 `receipts_in_flight` 过滤重复或非当前 owner 的播放停止回执，防止多端同时在线时重复触发结算。
- **麦克风音频上行所有权**：`active_asr_owner` 限定同一时刻仅允许单一 Viewer 发送二进制 Int16 PCM 帧（`opcode 0x2`、`<= 65536` 字节、偶数长度）；该 Viewer 断连时自动向 Producer 补发 `pause-asr`（`reason="client_disconnected"`）。
- **命令确认（`chat_command_acks.py`）**：基于 `cmdId` / `cmd.ack` 实现请求-应答语义，避免前端盲等状态收敛。

---

## 4. Tauri 桌面与移动端壳（`frontend/src-tauri/src/`）

| 子模块 | 路径 | 核心职责与关键行为 |
| --- | --- | --- |
| **应用入口与生命周期** | `lib.rs`、`main.rs`、`state.rs` | `#[cfg(desktop)]` 注册 58 个 IPC 命令、单实例锁、`shinsekai://` 协议、更新器、全局快捷键、托盘与提醒轮询，后台执行 `bootstrap_runtime`；`#[cfg(mobile)]` 精简为 5 个 `p2p_mobile_*` 命令并打开 Chaquopy 环回 URL。 |
| **受管 Python 运行时** | `runtime.rs`、`runtime_commands.rs`、`runtime/{managed,manifest,manifest_network,probe_runner,python_env,python_probe,pytorch,resolver}.rs` | 解析 `runtime_manifest.json`（支持 `extends` 继承，默认 `desktop-core`、Python `>=3.10,<3.14`、官方/国内 PyPI 镜像与探针），对候选环境评分分级（`Ready` / `MissingCoreDeps` / `MissingOptionalDeps` / `UnsupportedVersion` / `WrongArchitecture` / `BrokenBridge` / `BrokenPython`），提供 UI 一键修复与可选 Profile 安装（含 PyTorch CUDA 路由）。 |
| **Bridge 进程监督与清理** | `bridge.rs`、`bridge_restart.rs`、`process_guard.rs` | 选择空闲 `(P, P+1)` 端口对与随机 `bridge_auth_token`，清理 `PYTHONHOME`/`PYTHONPATH`/`LD_LIBRARY_PATH` 后通过 `pythonw.exe` 拉起 Bridge，纳入 Windows Job Object（`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`），最长等待 45s `/api/health` 就绪；重启或退出前先通过 HTTP 优雅关闭聊天、Agent 与运行时服务。 |
| **前端本地协议与目录定位** | `frontend_protocol.rs`、`project_root.rs`、`project_root/*`、`paths.rs` | 自定义 `shinsekai://`（Windows 映射为 `http://shinsekai.localhost`）加载 `.dist-current` / `.dist-releases` 并支持 `desktop_frontend_reload`；区分便携模式（`.shinsekai-portable`）与安装版数据目录。 |
| **自动更新** | `updater.rs` | 封装 `tauri-plugin-updater` 发出 `shinsekai:update-progress`；退出安装前先停 Bridge；支持 Windows Portable NSIS 参数传递及 macOS Portable 更新期间自动备份并合并 `site-packages`。 |
| **托盘、关闭策略与定时提醒** | `background.rs`、`reminders.rs`、`autostart.rs`、`atomic_file.rs` | 三语系统托盘菜单；原子持久化 `CloseAction`（`Exit`/`Tray`/`Cancel`）至 `background.json`；独立线程每 15s 轮询提醒状态并拉起原生提醒卡片窗口。 |
| **桌面交互扩展** | `window_controls.rs`、`aspect_resize.rs`、`screenshot_overlay.rs`、`desktop_files.rs` | 无边框窗口控制、小桌宠挂件与全局唤起快捷键、锁定宽高比拖拽缩放、全屏截图选区浮层与原生文件/导出保存对话框。 |

---

## 5. 远程访问与 Iroh P2P 设计（`application/remote/` + `src-tauri/src/p2p/`）

### 5.1 两种远程连接模式对比

| 模式 | 实现位置 | 适用场景 | 安全与网络特性 |
| --- | --- | --- | --- |
| **临时局域网模式（LAN）** | `frontend_bridge_core/transport/mobile_access.py` + `application/chat/host/mobile_access.py` | 同一局域网下免安装 App、手机浏览器扫码即连 | 按需临时开启 `0.0.0.0` HTTP（`P+2`）与 WS（`http_port+1`）监听，关闭会话即停；直接携带短期桥接令牌。 |
| **Iroh P2P 加密远程模式** | `frontend/src-tauri/src/p2p/`（19 个 Rust 模块）+ `application/remote/` | 跨公网/NAT 穿透的长期绑定伴聊（Android APK 连接桌面端） | 基于 QUIC（ALPN `/shinsekai/p2p/1`）+ 持久化 Ed25519 密钥（`data/p2p_identity.key`）；支持 L1 Bootstrap 节点发现（ETag/24h 缓存）、自建 BYO Relay 与默认中继回退（`DEFAULT_IROH_RELAY_URL` / QUIC 端口 `7842`）。 |

### 5.2 Iroh P2P 多路复用与令牌隔离协议

单一 QUIC 连接按首个流类型字节复用 3 类子流：

- `0x01`（`STREAM_TAG_CONTROL`）：长度前缀 JSON 控制信令（`PairRequest`/`PairResponse`、`AuthHello`/`AuthOk`/`AuthRevoked`、`Ping`/`Pong`），客户端每 12s 发送 `Ping`，连续 3 次（48s）未响应触发重连并上报 `p2p:mobile-state`（含直连/中继路径变化）。
- `0x02`（`STREAM_TAG_HTTP`）：HTTP 请求/响应代理至桌面 `127.0.0.1:<bridge_port>`。
- `0x03`（`STREAM_TAG_WS`）：WebSocket 帧隧道代理至桌面 `127.0.0.1:<ws_port>`。

**关键安全不变量（不可破坏）**：

1. **一次性配对码**：`pairing.rs:PairingSessionStore` 生成 16 字节随机 `pair_code`（默认 300s TTL，恒定时间比对，使用即焚），配对 URI 格式为 `shinsekai://pair?v=1&eid=...&relay=...&rqp=...&addr=...&code=...&exp=...&lan=...&name=...`，由 `application/remote/create_pairing_session.py:validate_pairing_uri()` 严格校验。
2. **设备持久化与实时吊销**：已配对设备经 `application/remote/manage_paired_devices.py` 存入 `YamlPairedDeviceStore`（`data/config/paired_devices.yaml`）；桌面端执行吊销时，Rust `P2pHost` 立即向活跃连接下发 `AuthRevoked` 并以错误码 `4003` 关闭 QUIC 连接。
3. **主令牌不离主机（Sentinel 替换）**：`p2p/host/http_rewrite.rs` 在桌面环回出站前显式拦截 `/api/remote*`（返回 `403 remote_desktop_only`），仅在访问本地 Python Bridge 时注入桌面 `bridge_token`，并在返回移动端前将 JSON/WS 中的桌面 `bridge_token` 替换为占位哨兵 `P2P_TOKEN_SENTINEL = "__SHINSEKAI_P2P_TOKEN__"`；移动端 `LocalProxy` 维护独立的本地随机十六进制 Token 与插件令牌表，将哨兵与桌面端口透明改写为手机本地环回代理地址。
4. **跨语言错误码契约**：Rust `p2p/protocol.rs` 的 7 个 `ERR_*` 常量（`PAIR_CODE_INVALID`、`PAIR_CODE_EXPIRED`、`DEVICE_REVOKED`、`PROTOCOL_MISMATCH`、`BRIDGE_UNAVAILABLE`、`RELAY_UNREACHABLE`、`PEER_OFFLINE`）与 Python `application/remote/` 的 `AppError` 错误码均由 `test_remote_error_i18n_contract.py` 强制校验三语字典覆盖。

---

## 6. 必须复用的既有抽象 & 常见反模式（Do / Don't）

### 必须复用（Do）

- **新增 Bridge HTTP 接口**：在 `frontend_bridge_core/routes/*_routes.py` 注册声明式 `Route` 并返回 `JsonResponse` / `BytesResponse` / `StreamResponse` / `TaskResponse`，业务处理全部下沉至 `application/` `verb_noun.py` 用例。
- **构造媒体或头像 URL**：后端统一使用 `BridgeResourceUrls.media_url()` / `avatar_url()`，确保外部路径自动进入白名单且兼容 P2P 令牌哨兵改写。
- **插件安全路由扩展**：若需向插件开放新宿主接口，显式审慎评估后仅在 `frontend_bridge_core/plugin_auth.py` 白名单中登记，严禁扩大通用通配放行。
- **远程配置保存**：更新 `SystemConfig` 时复用 `application/remote/manage_paired_devices.py:merge_preserved_remote_access()`，防止普通系统设置保存覆盖远程访问配置。
- **子进程管理**：新增桌面子进程统一纳入 `sdk/host/process_guard.py:ManagedProcessRegistry`（Python 侧）或 `process_guard.rs` Windows Job Object（Rust 侧），防止退出残留僵尸进程。

### 常见反模式（Don't）

- **不要**在 `frontend_bridge_core/` 中直接导入 `ai`、`core`、`plugin_system`、`subprocess`、`zipfile`、`tarfile` 或硬编码中文提示文本（`test_i18n_boundaries.py` 与 `test_import_boundaries.py` 会直接拦截）。
- **不要**绕过 `FileTransport.resolve_media_path` 直接读取用户传入的绝对路径文件。
- **不要**在多端 Viewer 同时在线时跳过 `chat_stream_ownership.py` 直接处理所有端上报的 `audio-playback-signal`（会导致重复触发结算与跳过台词）。
- **不要**允许 `/api/remote*` 接受远程请求或将桌面 Master Token 透传出 P2P Host。
- **不要**手工修改 `frontend/src-tauri/resources/*`（由 `pnpm prepare:tauri-resources` 生成）。

---

## 7. 相关文档

- [全局系统架构总览](SYSTEM_ARCHITECTURE_OVERVIEW_zh-CN.md)
- [前端与跨端 Platform Adapter 架构](FRONTEND_ARCHITECTURE_zh-CN.md)
- [聊天运行时与 DAG 工作流架构](../chat/CHAT_RUNTIME_AND_WORKFLOW_zh-CN.md)
- [Android 内嵌 Python 聊天运行时集成设计](../android/ANDROID_EMBEDDED_CHAT_RUNTIME_PLAN_zh-CN.md)
- [宿主 AI 能力与插件前端接口规范](../plugins/HOST_AI_AND_PLUGIN_API_zh-CN.md)
