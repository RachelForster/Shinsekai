# 桌面端全栈 E2E 测试框架（API Key / 本地模拟双模式）实施计划

> **状态**：草案（待评审，尚未实施）
> **目标源码目录**：`frontend/e2e/desktop/`、`frontend/playwright.desktop.config.ts`、`frontend/src-tauri/src/{paths,lib,updater}.rs`、`frontend/src-tauri/Cargo.toml`、`frontend_bridge_core/`（仅默认关闭的回环测试故障钩子）、`.github/workflows/desktop-e2e.yml`
> **关联设计文档**：[Shinsekai 通用测试计划](GENERAL_TEST_PLAN_zh-CN.md) · [Bridge 传输层、桌面壳与远程访问设计](../architecture/BRIDGE_DESKTOP_AND_REMOTE_ACCESS_zh-CN.md) · [前端与跨端 Platform Adapter 架构](../architecture/FRONTEND_ARCHITECTURE_zh-CN.md) · [配置模型与 Provider 规格 SSOT](../architecture/CONFIG_AND_PROVIDER_SPECS_zh-CN.md)
> **遵循约束**：`AGENTS.md`（分层边界、单文件 `<= 500` 行、全栈 i18n、Commit/PR 与必过验证门禁）

---

## 1. 背景与现状审计

对仓库现有端到端（E2E）测试基础设施进行盘点，核心现状与痛点如下：

| 现有位置 | 运行模式 | 当前覆盖与主要局限 |
| --- | --- | --- |
| `frontend/e2e/functionality.spec.ts`（898 行） | 前半段浏览器 Preview / `__SHINSEKAI_IPC__` Mock；后半段需手动起 Bridge 并传 `SHINSEKAI_API_BASE` + `SHINSEKAI_PROJECT_ROOT` | 聊天链路依赖脚本化假节点 `test/e2e/live_bridge_runtime.yaml`（`ScriptedLiveBridgeNode`），不经过真实 `LLMManager` / 云端 TTS / T2I 适配器；部分路由与控件仍沿用旧 `/settings/launch` 语义（现行已于 `AppRoutes.tsx` 重定向至 `/settings/templates`）。 |
| `frontend/e2e_cuj_test/`（18 个 spec） | 浏览器 Preview（`createBrowserPreviewPlatform()`）或注入 `__SHINSEKAI_IPC__` | 存在大量 `test.skip` 占位（如 `character-management` 0/4、`error-recovery` 0/4、`live-bridge` 0/4、`responsive-visual` 0/3、`background-management` 1/5）；部分用例依赖 `.field-row` 下标定位与硬编码中文文案；`playwright.cuj.config.ts` 未自管 `webServer` 且硬编码 `channel: "msedge"`。 |
| `frontend/e2e/{stage-ui,visual,*-smoke}.spec.ts` | 纯前端主题预览 / 视觉快照 / 本地媒体文件 | `stage-ui.spec.ts` 仅覆盖主题预览器 UI；`visual.spec.ts` 仅有 Linux 基线；L2D / MMD / VRM 冒烟依赖本地素材默认跳过。 |
| `test/e2e/{test_chat_flow,test_frontend_bridge_live_chat_path}.py` | Python `MockLLMAdapter` 或手工起 Bridge + `ScriptedLiveBridgeNode` | 不经真实浏览器渲染与真实云端模型调用，且 live 路径在 CI 中因缺少环境变量始终跳过。 |
| `.github/workflows/*.yml` | 单元 / 架构守卫 / 打包校验 / MSI→NSIS 迁移 | **目前没有任何一条 CI workflow 执行 Playwright E2E**；发版前主路径仍依赖 `GENERAL_TEST_PLAN_zh-CN.md` 人工回归。 |

同时，项目架构本身对建设“桌面端真全栈 E2E”非常友好：
1. **业务主链路已高度解耦于 Rust 壳**：90%+ 桌面能力经 `frontend_bridge.py` HTTP/WS（`createHttpPlatform`）与 `main.py` 聊天子进程闭环。
2. **Tauri 桌面壳已原生预留核心测试隔离变量**：`frontend/src-tauri/src/{paths,project_root,bridge}.rs` 已支持 `SHINSEKAI_PROJECT_ROOT`（直接隔离全部 `data/` 并自动跳过 `ProjectRootGate`）、`SHINSEKAI_BRIDGE_PORT`、`SHINSEKAI_FRONTEND_DIST`、`SHINSEKAI_SOURCE_ROOT` 与 `SHINSEKAI_RESTART_LOG`。
3. **云端 API Key 覆盖面高**：除 ASR 与重型本地媒体（如音乐翻唱）外，LLM / TTS / T2I / Vision 均已在 `config/specs/` 中拥有完整云端 Provider 支持，无需本地 GPU 或大整合包即可跑通桌面主链路。

---

## 2. 核心目标与非目标（Goals / Non-goals）

### 核心目标

1. **一套用例、双宿主复用**：新建独立的桌面全栈 E2E 套件 `frontend/e2e/desktop/`，通过统一 Fixture 抽象无缝支持：
   - **`bridge` 宿主（默认、跨平台、可进 PR CI）**：自动创建临时 `projectRoot`，拉起真实 `frontend_bridge.py` + `frontend/dist` + 真实 `main.py` 聊天子进程。
   - **`tauri` 宿主（Windows WebView2 CDP）**：自动启动 Tauri 桌面二进制，通过 `chromium.connectOverCDP` 接管 `main` 窗口与 `desktop_open_chat_window` 打开的独立透明 `chat` 窗口。
2. **一套用例、双层 AI 后端与可控协议事件**：
   - **`fake` 模式（默认，0 费用、离线安全）**：内置本地零依赖 `FakeOpenAiServer`，完整响应真实生产适配器所调用的 `/v1/models`、`/v1/chat/completions`（含 SSE 流式）、按请求 `response_format` 匹配编码的 `/v1/audio/speech`、`/v1/images/generations`，避免使用绕过 `LLMManager` 的 `ScriptedLiveBridgeNode`。
   - **可控 Bridge 事件与故障注入夹具**：在真实前端传输层（WebSocket 与 HTTP 轮询）上确定性覆盖乐观提交、回滚、`eventSeq` 合并、无说话者系统事件、投影写入中断恢复及 `/api/chat/close` 失败分支。
   - **`live` 模式（真 API Key 烟雾回归）**：通过环境变量注入云端服务商 API Key，执行结构化宽松断言，一键验证真实云端连通、对话、TTS、T2I / Vision 与（带 Pi 缓存的）Agent 链路。
3. **对齐通用测试计划与现行路由**：核心黄金路径直接覆盖 `GENERAL_TEST_PLAN_zh-CN.md` 第 1、2、3、5、6、7、8、10 节，使用现行路由（`/settings/api`、`/settings/characters`、`/settings/backgrounds`、`/settings/templates`、`/chat` / `/chat-stage`）与稳定语义选择器。

### 非目标（Non-goals）

- **不取代单元测试与架构守卫**：模块级边界、i18n 完整性与边界异常仍由 `pytest`、`vitest` 与 `cargo test` 承担。
- **不覆盖重型本地 AI / 硬件链路**：本地 GPT-SoVITS / Genie / GGUF、本地 ComfyUI、本地 ASR（麦克风实时采集）、音乐翻唱与 3D 模型重型渲染不纳入本套件必跑范围。
- **不在初期阶段大面积改造或删除旧 `frontend/e2e_cuj_test/`**：遵循「One PR, one concern」，新框架稳定后再单独立项清理或迁移旧占位文件。
- **不引入第二套前端 E2E Runner（如 WebDriverIO）**：聚焦复用仓库既有 `@playwright/test` 生态；Linux / macOS 桌面壳自动化待后续有跨平台 WebView 驱动诉求时再单独评估。

---

## 3. 总体架构与双宿主设计

```mermaid
flowchart TB
    PW["Playwright Test Runner\n(playwright.desktop.config.ts)"] --> FIX["fixtures.ts + desktopHarness.ts"]
    FIX -->|"SHINSEKAI_E2E_TARGET=bridge"| BR["Python frontend_bridge.py\n(临时 project-root + 随机端口/Token)"]
    FIX -->|"SHINSEKAI_E2E_TARGET=tauri (Windows)"| TAURI["Tauri shinsekai.exe\n(WebView2 CDP + 隔离 env)"]
    TAURI -->|"受管 runtime 拉起"| BR
    BR -->|"spawn main.py + WS :P+1"| CHAT["真实聊天子进程\n(LLMManager / Cloud TTS / T2I)"]
    CHAT -->|"SHINSEKAI_E2E_AI_MODE=fake"| FAKE["本地 FakeOpenAiServer\n(/v1/models, chat, speech, images)"]
    CHAT -->|"SHINSEKAI_E2E_AI_MODE=live"| CLOUD["真实云端 API\n(DeepSeek / OpenAI / Gemini / Qwen / SiliconFlow)"]
    FIX -->|"page.route + routeWebSocket"| CTRL["controllableBridgeEvents.ts\n(WS / 轮询状态权威与命令失败注入)"]
    CTRL -->|"拦截/编排 HTTP & WS"| BR
    FIX -->|"X-Shinsekai-Bridge-Token"| API["bridgeClient.ts\n(配置/history.db/分支与故障钩子断言)"]
    API --> BR
```

### 双宿主运行模式对比

| 维度 | `bridge` 宿主（默认） | `tauri` 宿主（Windows WebView2 CDP） |
| --- | --- | --- |
| **适用平台** | Windows / Linux / macOS | Windows（基于 WebView2 Chromium 内核） |
| **启动方式** | 自动选取空闲 `(P, P+1)` 端口对与随机 `authToken`，解析 Python（`SHINSEKAI_E2E_PYTHON` → `<repo>/runtime` → `python`），启动 `frontend_bridge.py --host 127.0.0.1 --port P --project-root <tmp> --frontend-dist frontend/dist --auth-token <token>`，轮询 `/api/health` 至 `200` | 带隔离 env 与 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=<cdp_port> --user-data-dir=<tmp>/webview2"` 拉起 `shinsekai.exe`，使用 `chromium.connectOverCDP` 连接，等待 `DesktopChrome` runtime 进入 `ready` |
| **凭据与页面接入** | 浏览器打开 `http://127.0.0.1:P/?shinsekai_bridge_token=<token>#/settings/api`，走同源 `createHttpPlatform` | 直接从已连接的 WebView `page.url()` 解析 Tauri 注入的 `shinsekai_bridge` 与 `shinsekai_bridge_token` 供 `bridgeClient` 使用 |
| **聊天舞台窗口与关闭路径** | 同页面路由切换至 `#/chat`；页内 `closeChatSurface` 并发触发 `/api/chat/close` 并导航回模板页（普通对话经默认回退至 `/#/settings/templates`，Story 模式至 `/#/settings/templates?mode=story&view=library`） | 通过 `browser.contexts()` / `page` 事件捕获 `desktop_open_chat_window` 创建的独立 `chat` WebviewWindow（`#/chat-stage`）；区分**页内 `closeChatSurface`**（隐藏窗口 → `/api/chat/close` → 销毁）与**原生 `CloseRequested`**（Rust `request_bridge_chat_close` 吞掉失败后直接销毁窗口）两条路径 |
| **数据与进程清理** | `POST /api/runtime/shutdown` 优雅停机 + 进程兜底强杀 + 删除临时 `projectRoot` | 优雅关闭 Tauri 主进程（Windows Job Object / 看门狗自动清理 Bridge 与聊天子进程）+ 删除临时目录 |
| **跨重启持久化验证** | `desktopSession.restart()` 保留同一个 `tempProjectRoot` 重启 Bridge 并刷新页面 | 同理保留 `tempProjectRoot` 重启 `shinsekai.exe` 并重连 CDP |

---

## 4. 纯 API Key 能力域盘点、双层 AI 后端与可控测试夹具

### 4.1 按 `config/specs/` 盘点各 AI 能力域的云端支持

| 能力域 | 规格事实源 | 纯 API Key 云端可用性 | E2E 处理策略 |
| --- | --- | --- | --- |
| **LLM** | `config/specs/llm.py` | 完整支持（DeepSeek、ChatGPT、Gemini、Claude、豆包、通义千问、硅基流动等） | **必测核心链路**：配置、连通检测、拉模型、模板生成、流式多轮对话与分支历史恢复。 |
| **TTS** | `config/specs/tts.py` | 完整支持（7 个 `managed_cloud`：`siliconflow-tts`、`openai-tts`、`qwen-tts`、`doubao-tts`、`minimax-tts`、`fish-audio-cloud`、`elevenlabs-tts`；其中 `openai-tts` 允许本机环回免 Key，且多个服务商支持复用 LLM Key） | **`fake` 模式必测**（走 `openai-tts` 指向 `FakeOpenAiServer`，显式匹配 `response_format`）；**`live` 模式按环境变量可选开启**。 |
| **T2I** | `config/specs/t2i.py` | 完整支持（5 个 `cloud`：`openai`、`gemini`、`siliconflow`、`doubao`、`minimax`） | **`fake` 模式必测**（走 `openai` 指向 `FakeOpenAiServer`）；**`live` 模式按环境变量可选开启**。 |
| **Vision** | `config/specs/vision.py` | 完整支持（6 个远程：`deepseek`、`chatgpt`、`gemini`、`claude`、`doubao`、`qwen`） | 可选烟雾用例（按环境变量启用）。 |
| **ASR** | `config/specs/asr.py` | **无纯云端 API Key Provider**（内置 `sherpa_onnx`、`vosk`、`faster_whisper`、`realtime_stt` 均为本地模型） | **跳过本地模型加载与真麦采集**；E2E 默认不启动本地 ASR，避免 CI 下载大模型与硬件依赖。 |

### 4.2 Layer 1：本地 `FakeOpenAiServer`（默认，PR CI 门禁）

在 `frontend/e2e/desktop/fakeOpenAiServer.ts` 实现轻量 Node `http` 服务（零新增三方依赖），绑定 `127.0.0.1:0` 随机端口，提供以下真实协议端点：

1. `GET /v1/models`：返回固定测试模型清单（如 `e2e-chat-model`、`e2e-vision-model`），供 API 设置页「获取模型列表」验证。
2. `POST /v1/chat/completions`：
   - 校验 `Authorization: Bearer <key>` 非空且与配置一致。
   - 支持 `stream: true`（标准 `text/event-stream` `data: {...}\n\n` + `data: [DONE]`）与 `stream: false` JSON 响应。
   - 根据请求上下文返回合法的 Shinsekai 对话 JSON（`{"dialog":[{"character_name":...,"speech":...,"sprite":"0"}]}`）、连通性探测回复或模板生成结果。
3. `POST /v1/audio/speech`（**严格遵循请求 `response_format`**）：
   - `ai/tts/adapters/openai_tts.py` 中的 `OpenAITtsAdapter` 默认请求 `response_format = "mp3"` 并按 `output_audio_extension` 落盘，`/api/media`（`frontend_bridge_core/routes/file_transport.py`）再按文件扩展名经 `mimetypes.guess_type()` 推断 `Content-Type`；若无条件返回 WAV，会把 WAV 字节以 `.mp3` / `audio/mpeg` 下发，导致播放完成回执不可靠。
   - 因此 `FakeOpenAiServer` 必须解析请求体中的 `response_format`（缺省按 OpenAI 契约视为 `"mp3"`）并返回**与扩展名及 MIME 严格匹配的合法音频字节**：
     - `wav` → 合法短静音 RIFF/PCM WAV（44 字节头 + PCM 静音帧，`Content-Type: audio/wav`）；
     - `mp3` → 合法最小静音 MPEG-1 Layer 3 帧字节（`Content-Type: audio/mpeg`）；
     - 其余未实现格式 → 显式返回 HTTP `400`，绝不把 WAV 字节伪装成其他格式返回。
   - 同时，E2E `fake` 默认 TTS 配置（`providerEnv.ts` / `01` & `03`）显式设置 `tts_extra_configs["openai-tts"].response_format = "wav"`（稳定覆盖 `require_riff=True` 与跨平台 Chromium/WebView2 `.wav` / `audio/wav` 解码），并另设断言验证 `FakeOpenAiServer` 对默认 `"mp3"` 请求同样输出合法 `audio/mpeg`。
4. `POST /v1/images/generations`：返回 `{"data":[{"b64_json":"<1x1-png-base64>"}]}`，让 `ai/t2i/adapters/openai_images.py` 跑完真实解码与落盘链路。
5. **请求记录器**：暴露 `getRequests()` / `reset()`，供测试精准断言“第二轮续聊确实携带了目标活动分支的历史上下文”、“保存的 API Key、模型 ID 与 TTS `response_format` 真正生效”。

### 4.3 Agent `fake` / CI 模式的 Pi 运行时策略

经核查代码链路，`ApplicationServices.start_agent()`（`application/runtime/services.py`）默认经 `prepare_pi_agent()`（`application/agent/pi_configuration.py`）调用 `PiRuntimeManager(root / "runtimes" / "pi").ensure()`（`core/agent/pi_runtime.py`）。在干净的临时 `projectRoot` 中，`<tmp>/data/agent/runtimes/pi/<PI_VERSION>-<platform>/installed.json` 不存在，触发 Agent 请求时会尝试从 GitHub 下载官方 Pi 归档并校验 SHA-256。因此，**仅安装 `requirements-runtime-core.txt` 的离线 PR CI 绝不能把未预置 Pi 的真实 Agent 用例直接放入默认必跑套件**。

本计划采用明确隔离的双轨策略：

1. **默认 `bridge-e2e` PR 门禁（零外网、离线安全）**：`05-cloud-capabilities-smoke.spec.ts` 默认只必跑纯 HTTP 的云端 T2I（指向 `FakeOpenAiServer`）；**真实 Pi Agent 抽屉用例默认不进入无缓存的裸 PR 套件**，未提供 Pi 缓存且未注入替代测试 backend 时显式 `test.skip`，杜绝隐式拉取 GitHub Release。
2. **独立 Agent E2E 目标（`test:e2e:desktop:agent` / `agent-pi-e2e` Job）**：
   - **主方案 —— 官方 Pi 运行时预置与缓存**：新增 `SHINSEKAI_E2E_PI_CACHE_DIR` 环境变量。CI 通过 `actions/cache` 按 `core/agent/pi_runtime.py` 锁定的 `PI_VERSION` 与平台键缓存已下载/解压的官方 Pi 运行时（含 `installed.json` 或 `downloads/<archive>`）；`desktopHarness.ts` 创建临时 `projectRoot` 时，在启动 Bridge 前将缓存拷贝或硬链接（禁止软链接，因 `PiRuntimeManager.inspect()` 明确拒绝 symlink）至 `<tmp>/data/agent/runtimes/pi/`，令 `PiRuntimeManager.inspect()` 零外网命中校验缓存，随后由真实 Pi backend 连接 `FakeOpenAiServer`（0 费用）或真实云端 API（`live`）。
   - **备选纯离线 UI↔Bridge 契约目标（若后续需要将 Agent 抽屉并入无 Pi 缓存的默认 PR 门禁）**：必须通过独立测试启动入口复用 `AgentRuntime(..., prepare=..., service_factory=...)`（`application/agent/runtime.py` 已支持依赖注入）挂载本地 stub `AgentBackend`，保持生产默认装配零变更。

### 4.4 可控 Bridge 事件与故障注入夹具（覆盖双传输状态权威与异常路径）

普通 `FakeOpenAiServer` 正常对话无法稳定触发前端双传输、乱序 `eventSeq`、命令拒绝回滚、无说话者系统事件、投影写入中断或 Rust 侧 `/api/chat/close` 失败等关键生产分支。计划拆分为两层轻量夹具：

1. **前端传输与事件控制层（`frontend/e2e/desktop/controllableBridgeEvents.ts`）**：
   - 直接复用仓库已有 `@playwright/test` 1.60 的 `page.route()` 与 `page.routeWebSocket()`，驱动真实前端生产栈（`createHttpPlatform` → `chatHttpPlatform.ts` → `useChatStageEvents` → `useChatStageCommands` → `chatStageReducer`），不引入 Mock UI：
   - **双传输切换**：既支持真实可控 WebSocket 事件流（`transportMode: "websocket", transportState: "connected"`），也支持阻断/超时 WS 握手或省略 `wsUrl` 以进入 `chatHttpPlatform.ts` 的 **HTTP 轮询回退**（`transportMode: "snapshot", transportState: "polling"`）。
   - **确定性事件编排**：按用例精确注入相等/落后/推进 `eventSeq` 的 HTTP `/api/chat/snapshot` 水合响应与 WS 帧、具名角色/旁白 `NARR`/无说话者系统 `dialog.end`（`isSystem: true, speaker: ""`）与 `notification.change` 通知、`session.closed`、`options.show`，以及让 `POST /api/chat/command` 返回拒绝错误触发 `rollbackUserSubmission`；同时也可拦截浏览器/WebView 页内 `POST /api/chat/close` 验证失败分支。
2. **后端默认关闭的回环测试故障钩子（仅 `SHINSEKAI_E2E_TEST_HOOKS=1` 启用）**：
   - 仅用于浏览器 `page.route()` 拦截不到的后端/Rust 原生链路（详见 §5.2）：
     - 令下一次 `POST /api/chat/close` 返回 HTTP `500`（供 Tauri 原生 `WindowEvent::CloseRequested` 路径下 Rust `request_bridge_chat_close` 直连 `127.0.0.1:<port>` 时验证失败吞错行为）；
     - 令 `project_story_history` 在写 `active.json` 前或写完 `active.json`、写 `branches.json` 前注入受控中断（并结合重启前后磁盘状态校验分支身份与历史修复）。

### 4.5 Layer 2：真实 API Key 烟雾模式（`SHINSEKAI_E2E_AI_MODE=live`）

所有密钥仅通过环境变量传入，严禁写入仓库或日志：

| 环境变量 | 必填（`live` 模式） | 说明与默认值 |
| --- | --- | --- |
| `SHINSEKAI_E2E_AI_MODE` | 否 | `fake`（默认）或 `live`（设 `SHINSEKAI_E2E_LIVE=1` 等价） |
| `SHINSEKAI_E2E_TARGET` | 否 | `bridge`（默认）或 `tauri` |
| `SHINSEKAI_E2E_LLM_PROVIDER` | 否 | Provider ID，需与 `config/specs/llm.py` 一致（默认 `ChatGPT`，常用 `Deepseek` / `Gemini` / `通义千问` / `硅基流动`） |
| `SHINSEKAI_E2E_LLM_API_KEY` | **是** | 云端 LLM API Key |
| `SHINSEKAI_E2E_LLM_MODEL` | **是** | 建议选用便宜且响应快的模型（如 `deepseek-chat`、`gpt-4o-mini`、`gemini-2.5-flash-lite`、`qwen-plus`） |
| `SHINSEKAI_E2E_LLM_BASE_URL` | 否 | 自定义中转/兼容端点；留空时使用 Provider 默认 Base URL |
| `SHINSEKAI_E2E_TTS_PROVIDER` | 否 | 可选云端 TTS（如 `openai-tts`、`siliconflow-tts`、`qwen-tts`）；未配置时设为 `none` |
| `SHINSEKAI_E2E_TTS_API_KEY` | 否 | 云端 TTS Key；若所选 TTS 支持复用 LLM Key 可省略 |
| `SHINSEKAI_E2E_TTS_MODEL` | 否 | 云端 TTS 模型覆盖 |
| `SHINSEKAI_E2E_T2I_PROVIDER` / `SHINSEKAI_E2E_T2I_API_KEY` | 否 | 提供时运行云端生图烟雾用例，否则自动 `test.skip` |
| `SHINSEKAI_E2E_PI_CACHE_DIR` | 否 | 预置官方 Pi 运行时缓存目录；提供时运行真实 Pi Agent 抽屉用例，否则在离线/无缓存环境中显式 `test.skip` |
| `SHINSEKAI_E2E_PYTHON` | 否 | `bridge` 模式显式指定 Python 解释器路径 |
| `SHINSEKAI_E2E_TAURI_BIN` | 否 | `tauri` 模式显式指定 `shinsekai.exe` 路径 |

**防抖动断言准则（`live` 模式）**：
- 断言**协议、存储权威与状态收敛**：连接测试成功、WS 收到 `dialog.end`、角色对白非空、状态收敛到 `idle`、目标活动分支在 `branches.json` 中的 `activeBranchId` 与 `history.db` 对应分支回合（含 `user` 与 `assistant`）及 `active.json` 投影一致、TTS 开启时 `/api/media` 返回 HTTP `200` 且 `Content-Type` 与落盘格式匹配且字节数 `> 0`。
- **禁止**在 `live` 模式下断言模型生成的具体自然语言文案，防止大模型输出随机性导致假红。

---

## 5. 最小测试隔离与故障钩子（Rust + Bridge 改动规范）

### 5.1 Tauri 桌面壳隔离钩子（Rust）

经排查 `frontend/src-tauri/src/`，现有代码已支持 `SHINSEKAI_PROJECT_ROOT` 与 `SHINSEKAI_BRIDGE_PORT`（且 `bridge.rs:sanitize_python_environment` 仅移除 `PYTHONHOME`/`PYTHONPATH`/AppImage `LD_LIBRARY_PATH`，会透传 `SHINSEKAI_E2E_*` 环境变量给子 Bridge），仅存在 3 处阻碍桌面端隔离自动化的硬编码点。计划以**极小、严格 opt-in（默认全关）、零用户行为变化**的方式补充环境变量钩子：

1. **隔离 `app_config_dir`（避免污染 `%APPDATA%/studio.shinsekai/background.json`）**
   - 位置：`frontend/src-tauri/src/paths.rs`（当前 255 行；避免直接扩充已超过 500 行的 `background.rs`）。
   - 改动：新增 `resolve_app_config_dir(app)`，当 `SHINSEKAI_E2E_APP_CONFIG_DIR` 为非空路径时返回并创建该目录，否则回退 `app.path().app_config_dir()`；`resolve_project_root` 与 `background::setup` 统一复用。
2. **允许并发/独立测试实例（避免与开发者本机已开客户端冲突）**
   - 位置：`frontend/src-tauri/src/lib.rs`（当前 399 行）。
   - 改动：仅当 `SHINSEKAI_E2E_ALLOW_MULTI_INSTANCE=1` 时跳过 `tauri_plugin_single_instance::init(...)` 注册；提取纯函数便于单元测试。
3. **关闭启动自动更新检查（避免访问 GitHub 弹出 `StartupUpdatePrompt`）**
   - 位置：`frontend/src-tauri/src/updater.rs`（当前 468 行）。
   - 改动：在 `desktop_update_check` 开头判断 `SHINSEKAI_E2E_DISABLE_UPDATE_CHECK=1`，命中时直接返回 `Ok(None)`。
4. **可选 Release DevTools Feature**
   - 位置：`frontend/src-tauri/Cargo.toml`。
   - 改动：增加 `[features] e2e-devtools = ["tauri/devtools"]`，供按需构建带 WebView2 CDP 的 Release 测试包（默认 `tauri build` 不开启，Debug 构建天然支持 CDP）。

> 上述 3 个运行时钩子均需配套 Cargo 单元测试，并在执行 `cargo fmt --check` 与 `cargo test` 后方可合入。

### 5.2 Bridge 默认关闭的回环测试故障钩子（Python）

- **严格开关与安全边界**：仅当显式设置 `SHINSEKAI_E2E_TEST_HOOKS=1` 且监听绑定在回环地址（`127.0.0.1`）时，才在 `frontend_bridge_core/` 注册内存态一次性故障表（经现有 `X-Shinsekai-Bridge-Token` 鉴权访问；生产与常规运行未设该变量时一律返回 `404`、零额外分支开销、不在 `frontend_bridge_core/` 做裸文件 I/O）。
- **最小故障集合**：
  1. `chat_close_fail_once`：令下一次 `POST /api/chat/close` 返回 HTTP `500`，用于实测 Tauri 原生 `CloseRequested` 路径下 Rust `request_bridge_chat_close` 失败后吞错销毁窗口及会话遗留结果。
  2. `story_projection_interrupt_before_write`：支持在 `project_story_history` 写 `active.json` 前或写完 `active.json`、写 `branches.json` 前抛出受控中断错误，用于实测各投影写入阶段中断后重启的分支身份与历史修复路径。

---

## 6. 新增文件规划与体积预算

严格遵循 `AGENTS.md` §5（每个源码文件 `<= 500` 行）与 §6（命名规范）：

| 文件路径 | 预计行数 | 职责 |
| --- | --- | --- |
| `frontend/playwright.desktop.config.ts` | ~70 | 桌面全栈 Playwright 配置（`workers: 1`、超时、环回 `NO_PROXY`、失败 trace/截图） |
| `frontend/e2e/desktop/fakeOpenAiServer.ts` | ~250 | 本地 Fake OpenAI-compatible Server（models / chat SSE & JSON / 按 `response_format` 匹配 `wav`&`mp3` 的 audio speech / images） |
| `frontend/e2e/desktop/providerEnv.ts` | ~150 | `fake` / `live` 双模式环境变量解析、`openai-tts` 默认 `response_format: "wav"` 显式配置与 `SHINSEKAI_E2E_PI_CACHE_DIR` 校验 |
| `frontend/e2e/desktop/bridgeClient.ts` | ~190 | 带 `X-Shinsekai-Bridge-Token` 的后端 HTTP 断言、`branches.json`/`history.db`/`active.json` 校验辅助、故障钩子装配与会话清理 |
| `frontend/e2e/desktop/controllableBridgeEvents.ts` | ~220 | 基于 `page.route` + `page.routeWebSocket` 的可控 Bridge 事件与 WS / 轮询双传输夹具 |
| `frontend/e2e/desktop/desktopHarness.ts` | ~340 | `bridge` 与 `tauri`（CDP）双宿主生命周期管理、临时目录隔离、Pi 缓存水合与 `restart()` |
| `frontend/e2e/desktop/fixtures.ts` | ~170 | Playwright `test`/`expect` 扩展 Fixture、弹窗预置与控制台错误收集 |
| `frontend/e2e/desktop/01-api-setup-persistence.spec.ts` | ~130 | API 配置、连通/模型拉取、保存与跨重启持久化 |
| `frontend/e2e/desktop/02-asset-packages-roundtrip.spec.ts` | ~190 | `.char` / `.bg` 导入导出、`/api/media` 双分隔符可解析性与分隔符/大小写/未知路径归属夹具 |
| `frontend/e2e/desktop/03-chat-lifecycle-and-tts.spec.ts` | ~240 | 真实 `main.py` 流式回复、TTS 格式/MIME/播放回执、分支 fork/switch 与投影中断重启恢复、浏览器 `/chat` 页内关闭（成功/失败） |
| `frontend/e2e/desktop/04-chat-state-authority.spec.ts` | ~250 | WS 与 HTTP 轮询双传输下的状态权威矩阵（文本/选项乐观提交与拒绝回滚、`eventSeq` 合并、具名/无说话者事件、会话关闭与水合） |
| `frontend/e2e/desktop/05-cloud-capabilities-smoke.spec.ts` | ~160 | 云端 T2I（默认运行）与带 Pi 缓存/注入策略隔离的 Agent 助手抽屉烟雾用例 |
| `frontend/e2e/desktop/06-tauri-shell-smoke.spec.ts` | ~200 | Tauri 桌面壳标题栏、runtime ready、独立 `/chat-stage` 窗口，拆分页内 `closeChatSurface` 与原生 `CloseRequested`（含 `/api/chat/close` 失败注入） |

---

## 7. 黄金路径测试用例设计（与通用测试计划映射）

| Spec 文件 | 对应 `GENERAL_TEST_PLAN_zh-CN.md` | 核心操作步骤 | `fake` 模式断言 | `live` 模式断言 |
| --- | --- | --- | --- | --- |
| `01-api-setup-persistence` | §1 新用户最小设置、§7 配置持久化与重启恢复 | 打开 `/#/settings/api` → 填写云端 LLM（Provider/URL/Key/Model）→ 点击「测试连接」与「获取模型列表」→ 配置云端 TTS（`fake` 显式设 `response_format="wav"`）→ 保存 → 执行 `desktopSession.restart()` → 刷新回读 | Fake Server 收到 `/v1/models` 与探测请求；重启后 UI 与 `/api/config` 字段（含 TTS `response_format`）完全一致 | 连通提示成功、模型列表非空或无报错；重启后 UI 与 `/api/config` 保留已保存配置 |
| `02-asset-packages-roundtrip` | §2 角色包导入导出、§3 背景包导入导出 | 经 Bridge 导出内置角色 `.char` 与背景 `.bg` → 在 `/#/settings/characters` 与 `/#/settings/backgrounds` 通过 `<input type="file">` 导入 → 校验媒体解析与专门的分隔符/大小写/未知路径归属夹具 | 角色/背景数递增；落盘路径（含 Windows 原生 `\` 与 POSIX `/`）均可经 `/api/media` 返回 `200` 且 MIME/内容有效；专门夹具验证分隔符归一化保原值、大小写归属与未知路径回退 | 同 `fake` 模式（无外部 AI 依赖） |
| `03-chat-lifecycle-and-tts` | §5 聊天模板与启动聊天、§6 聊天记录保存与恢复 | 打开 `/#/settings/templates` → 启动聊天 → 首轮对话 + TTS 播放 → 分支 fork/switch + 重启恢复 → 投影写入中断（`active.json` 已写、`branches.json` 未写）后强制重启恢复 → 浏览器 `/chat` 页内关闭（正常与 `/api/chat/close` 失败注入） | SSE 流式输出；TTS 请求 `response_format`、落盘扩展与 `/api/media` `Content-Type` 一致并触发播放完成回执；重启后 `branches.json` 的 `activeBranchId`、`history.db` 对应分支回合与续聊上下文全部吻合；`/chat` 关闭在成功/失败下均完成预期导航且失败时显式核验并回收遗留会话 | 状态收敛至 `idle`、两轮非空对白、TTS 格式与媒体有效、重启后 `activeBranchId` 与 `history.db` 分支消息一致且可续聊 |
| `04-chat-state-authority` | §5 聊天舞台交互与实时同步 | 通过 `controllableBridgeEvents.ts` 在 **WebSocket** 与 **HTTP 轮询（`polling`）** 下分别驱动文本/选项提交、乱序水合与事件、系统通知、会话关闭与命令拒绝 | 双传输下覆盖 `send-message`/`submit-option` 乐观展示与拒绝回滚、相等/落后/推进 `eventSeq` 合并、具名/旁白 `NARR`/无说话者系统事件保留语义、会话关闭与水合 | 同 `fake` 模式（由可控 Bridge 事件驱动，无外部 AI 依赖） |
| `05-cloud-capabilities-smoke` | §8 插件与工具基础检查（及云端多模态） | 触发一次云端 T2I 生成；当提供 `SHINSEKAI_E2E_PI_CACHE_DIR`（或注入测试 Agent backend）时打开 Agent 助手抽屉发送查询 | T2I 默认必跑并经 `FakeOpenAiServer` 落盘有效 PNG；Agent 仅在缓存预置/注入目标中运行并收敛至完成，裸离线 CI 中显式 `test.skip` 杜绝下载 Pi | T2I 按环境变量启用；Agent 仅在同时提供 `SHINSEKAI_E2E_PI_CACHE_DIR` 与云端 LLM Key 时运行，断言任务完成且结果非空 |
| `06-tauri-shell-smoke` | §10 桌面壳与多窗口集成 | 仅 `SHINSEKAI_E2E_TARGET=tauri` 运行：检查标题栏、`desktop_runtime_state` 为 `ready`、打开独立 `/chat-stage` 窗口，分别测试**页内 `closeChatSurface`** 与 **原生 `CloseRequested`** 的正常及 `/api/chat/close` 失败分支 | 页内关闭校验「隐藏→`/api/chat/close`→销毁」顺序与失败时不卡死；原生关闭校验 Rust 吞掉 `/api/chat/close` 500 失败后仍销毁窗口并显式断言/回收遗留 Bridge 会话；主窗口始终保持不跳转且可交互 | 同 `fake` 模式 |

### 关键可执行契约明细（PR 2 / PR 3 落地必验）

1. **资源包路径与归属不变量（`02`）**：
   - `core/packaging/zip_io.py:format_restored_path()` 在可相对化时保留宿主路径分隔符（Windows 下为 `\`），`frontend_bridge_core/routes/file_transport.py:resolve_project_path()` 同时尝试原始与 `/` 拼写，而前端 `initialSpriteSelection.ts` 仅在归属匹配时归一化分隔符并保留原始值。
   - 因此**严禁将“媒体路径含 `\`”判为导入失败**。用例必须：(a) 断言导入后的角色立绘/语音与背景路径均可经 `/api/media` 返回 `200`（并交叉校验 `/` 与 `\` 两种拼写）；(b) 使用专门 fixture 校验分隔符差异归属（保留原值）、大小写敏感/不敏感归属语义（POSIX vs Windows `normcase`），以及未知路径回退（`preserveUnknown` 保留外部未知路径、拒绝跨角色路径）。
2. **分支持久化与中断恢复契约（`03`）**：
   - 真实读取链路（`core/chat_history/storage.py:read_active_chat_history` 与 `ai/llm/history_manager.py:load_chat_history`）先从 `branches.json` 读取 `activeBranchId`，再优先读取该分支在 `history.db` 中的回合，`active.json` 仅作投影；而 `application/story/history_projection.py:project_story_history` 按 `active.json` → `branches.json` 顺序写入。
   - 用例除校验单分支续聊外，必须覆盖：(a) **fork 新分支 + 写入差异化回合 + 切换活动分支 + `desktopSession.restart()`**，同时断言恢复后的 `activeBranchId`（分支身份）、`history.db` 对应分支回合与下一轮发送给 `FakeOpenAiServer` 的历史上下文；(b) **在每次投影写入之间（写 `active.json` 前，以及写完 `active.json`、写 `branches.json` 前）分别触发强制中断并重启**，验证恢复逻辑修复 `branches.json` / `history.db` / `active.json`，且活动分支身份与消息内容均无漂移。
3. **双传输状态权威矩阵（`04`）**：
   - 必须在 **WebSocket（`connected`）** 与 **HTTP 轮询（`polling`）** 两条传输下分别执行：
     - `send-message` 与 `submit-option` 各自的乐观更新（含提交后继续编辑草稿/附件时不被回滚覆盖）；
     - HTTP `/api/chat/snapshot` 水合与 WS 帧按 `eventSeq` 合并：**相等（`===`）**、**落后（`<`）**与**推进（`>`）**序列；
     - 具名角色对白、`NARR` 旁白、**无说话者系统事件**（`dialog.end` 且 `isSystem: true, speaker: ""`）与 `notification.change` 瞬态通知（验证无说话者系统事件保留既有乐观展示及上一轮对白/选项，除非收到全新选项）；
     - `session.closed` / `replaceSession` 跨会话切换的水位重置与重水合；
     - `/api/chat/command` 返回拒绝错误时对 `send-message` 与 `submit-option` 各自触发 `rollbackUserSubmission` 精确恢复并展示错误提示。
4. **窗口关闭双路径与失败注入（`03` 浏览器 `/chat` + `06` Tauri `/chat-stage`）**：
   - **页内 `closeChatSurface`（`frontend/src/shared/desktop/chatWindow.ts`）**：
     - 浏览器 `/chat`：正常与 `/api/chat/close` 注入 `500` 时均完成导航离开舞台（普通会话回 `/#/settings/templates`，Story 会话回 `/#/settings/templates?mode=story&view=library`）；正常路径校验会话转空闲，失败路径校验 Bridge 会话遗留状态并在 teardown 显式关闭回收。
     - Tauri `/chat-stage`：通过事件时间戳/探针校验严格顺序「先隐藏 `chat` 窗口 → 调用 `/api/chat/close` → 销毁 `chat` 窗口」，且注入 `/api/chat/close` 失败时仍按序完成隐藏与销毁、主窗口无跳转且可交互、显式核验并回收遗留会话。
   - **原生 `WindowEvent::CloseRequested`（`frontend/src-tauri/src/lib.rs` + `bridge_restart.rs`）**：
     - 正常路径：触发原生窗口关闭，校验 Rust 侧发出 `/api/chat/close`、销毁 `chat` 窗口、`/api/chat/snapshot` 回归空闲、主窗口可交互。
     - 失败路径：通过 §5.2 的 `chat_close_fail_once` 故障钩子令 Rust 直连的 `/api/chat/close` 返回 `500`，断言 Rust 吞掉失败并写入 `restart_debug_log` 后仍销毁 `chat` 窗口、主窗口保持可交互，同时显式断言 Bridge 侧会话尚未关闭（遗留活跃状态），随后在用例收尾显式调用 `/api/chat/close` 清理。

---

## 8. 脚本入口、CI 编排与分阶段 PR 路线

### 8.1 `frontend/package.json` 入口脚本

- `test:e2e:desktop`：`playwright test --config playwright.desktop.config.ts`（默认 `bridge` + `fake`，离线安全、开箱即跑）
- `test:e2e:desktop:agent`：针对 `05-cloud-capabilities-smoke.spec.ts` 中 Agent 抽屉用例的专项入口（消费 `SHINSEKAI_E2E_PI_CACHE_DIR` 预置缓存或测试注入 backend）
- `test:e2e:desktop:live`：以 `SHINSEKAI_E2E_AI_MODE=live` 运行（消费环境变量中的云端 API Key）
- `test:e2e:tauri`：以 `SHINSEKAI_E2E_TARGET=tauri` 运行（Windows WebView2 CDP）

### 8.2 CI 工作流规划（`.github/workflows/desktop-e2e.yml`）

1. **`bridge-e2e`（PR & `main` push 自动运行，0 费用、零外网下载）**：
   - 运行环境：`ubuntu-latest`（Python 3.10 + Node 20 + pnpm 9 + Playwright Chromium）。
   - 安装 `requirements-runtime-core.txt` → 构建 `frontend/dist` → 执行 `pnpm test:e2e:desktop`（`bridge` + `fake`，覆盖 `01`–`04` 及 `05` 的纯 HTTP T2I 用例；未配置 Pi 缓存时真实 Pi Agent 用例自动显式 `test.skip`）。
   - 失败时自动上传 `frontend/test-results/`（含 Playwright `trace.zip` 与截图）供排障。
2. **`agent-pi-e2e`（`workflow_dispatch` / 定时或涉及 `application/agent/`、`core/agent/` 变更时触发，0 API 费用）**：
   - 使用 `actions/cache` 按 `core/agent/pi_runtime.py` 的 `PI_VERSION` + 平台键缓存官方 Pi 运行时至 `SHINSEKAI_E2E_PI_CACHE_DIR`，执行 `pnpm test:e2e:desktop:agent` 连接 `FakeOpenAiServer`，既验证真实 Pi 进程闭环又避免每次重复下载。
3. **`live-api-e2e`（仅 `workflow_dispatch` 手动触发，面向 RC / 发版前）**：
   - 接受 `llm_provider`、`llm_model`、`tts_provider` 等手动输入参数，密钥从 GitHub Actions Secrets 读取（`SHINSEKAI_E2E_LLM_API_KEY` 等）。
   - 仅运行 `live` 烟雾集，避免在常规 PR 上消耗 API 额度或暴露外部服务波动风险。
4. **`tauri-windows-e2e`（阶段 3 可选接入 `workflow_dispatch` / RC）**：
   - 在 `windows-latest` 上使用构建好的带 `e2e-devtools` 特征的 Tauri 包运行 `SHINSEKAI_E2E_TARGET=tauri`（含 `06-tauri-shell-smoke` 双路径关闭与失败注入）。

### 8.3 分阶段实施路线（推荐按 PR 拆分）

- **PR 1（本 PR）**：落地架构与实施计划文档 `docs/releases/DESKTOP_E2E_TEST_PLAN_zh-CN.md` 并更新 `docs/README.md` 索引，先对齐方案边界、可执行契约与 CI 策略。
- **PR 2（核心底座 + Bridge/Fake 自动化进 CI）**：
  - 落地 `playwright.desktop.config.ts`、`fakeOpenAiServer.ts`（含 `response_format` 匹配）、`providerEnv.ts`、`bridgeClient.ts`、`controllableBridgeEvents.ts`、`desktopHarness.ts`（先含 `bridge` 宿主）、`fixtures.ts` 及默认关闭的回环测试故障钩子。
  - 落地 `01`、`02`、`03`、`04` 四条核心用例与 `05` 的纯 HTTP T2I 部分，新增 `test:e2e:desktop` 脚本。
  - 接入 `.github/workflows/desktop-e2e.yml` 的 `bridge-e2e` Job。
- **PR 3（Windows Tauri CDP 宿主 + Pi 缓存 Agent + 真 API Key 烟雾）**：
  - 合入 `src-tauri` 3 个最小隔离钩子与 `e2e-devtools` feature 及对应 Cargo 单元测试。
  - 补全 `desktopHarness.ts` 的 `tauri`（CDP）驱动与 Pi 缓存水合逻辑，落地 `05` Agent 专项用例与 `06-tauri-shell-smoke`（拆分页内/原生双路径关闭与 `/api/chat/close` 失败注入）。
  - 补齐 `agent-pi-e2e`、`live-api-e2e` 与 `tauri-windows-e2e` workflow，并更新 `GENERAL_TEST_PLAN_zh-CN.md` 自动化对照说明。
- **PR 4（后续可选收尾）**：评估并清理/迁移 `frontend/e2e_cuj_test/` 中的陈旧 `test.skip` 占位与失效旧路由引用。

---

## 9. 风险与缓解措施

| 风险 | 影响 | 缓解措施 |
| --- | --- | --- |
| **Tauri 受管 Python 运行时硬约束** | `python_probe.rs` 仅探测 `<source_root>/runtime`，本地若未跑 `pnpm prepare:runtime` 则 `tauri` 模式启动失败 | 在 `desktopHarness.ts` 启动前显式预检 `<repo>/runtime` 并输出清晰指引（`pnpm prepare:runtime`）；`bridge` 模式不受此限制，可直接复用任意 Python / conda 环境。 |
| **Agent 触发官方 Pi 运行时外网下载** | 临时 `projectRoot` 无缓存时 `PiRuntimeManager.ensure()` 访问 GitHub，导致离线/受限 PR Runner 失败或超时 | 默认 `bridge-e2e` 隔离真实 Pi Agent 用例；专项 `agent-pi-e2e` 通过 `actions/cache` + `SHINSEKAI_E2E_PI_CACHE_DIR` 预置校验缓存（或独立测试入口注入 stub backend），未预置时显式 `test.skip`。 |
| **原生文件选择对话框无法被 Playwright 操作** | `tauri-plugin-dialog` 阻塞文件导入导出自动化 | 导入测试统一通过页面 DOM `<input type="file">` 触发（跳过原生弹窗）；导出校验通过 Bridge API / 落盘文件路径断言，避免点击系统文件对话框。 |
| **关闭失败或投影中断造成测试间会话遗留** | 注入 `/api/chat/close` 500 或模拟投影中断后可能留下未关闭的聊天子进程或脏目录 | 每个关闭失败用例显式断言遗留状态并在 `afterEach` 经 `bridgeClient` 强制关闭会话；每次运行与中断恢复均在独立 `tempProjectRoot` 内执行，结束后优雅停机并彻底清理临时目录。 |
| **首次启动弹窗干扰（Onboarding / FeatureHighlights / Update）** | 干净目录进入页面后自动跳转 `/settings/onboarding` 或弹出新功能提示/更新框 | `fixtures.ts` 通过 `addInitScript` 预置 `shinsekai-onboarding-seen` 与 `shinsekai-feature-highlights-seen`；Tauri 侧通过 `SHINSEKAI_E2E_DISABLE_UPDATE_CHECK=1` 禁用更新检查；需要专门测试 Onboarding 时可单用例关闭预置。 |
| **并发与端口冲突 / 僵尸子进程** | `frontend_bridge.py` 或 `main.py` 残留导致下次运行失败 | 强制 `workers: 1`；动态分配空闲 `(P, P+1)` 端口对；`afterAll`/`afterEach` 中先调用 `/api/runtime/shutdown` 再做进程树清理；Tauri 在 Windows 下由 Job Object 兜底销毁子进程。 |
| **真实 API Key 泄露或账单超支** | 日志打印密钥或 PR 触发高频调用 | `live` 模式严禁在普通 PR 自动触发；禁止在断言/日志/trace 中打印 API Key；CI 仅限 `workflow_dispatch` + 廉价快模型 + `timeout` 上限保护。 |
| **UI 文案随三语或版本微调导致选择器脆断** | E2E 频繁假红 | 优先使用稳定 `id`、ARIA role、结构化类名或在必要关键表单控件补充少量语义 `data-testid`，避免依赖 `.field-row` 下标。 |

---

## 10. 验收标准（Definition of Done）

待后续代码 PR（PR 2 / PR 3）落地时，需满足以下全部条件：
1. 本地执行 `pnpm build && pnpm test:e2e:desktop` 在干净临时目录下 **100% 通过**（含格式匹配的 Fake TTS、`/api/media` 双分隔符与归属夹具、分支身份与投影中断恢复、WS 与轮询双传输状态权威、浏览器 `/chat` 关闭正常/失败路径），零外网下载、零残留进程与临时文件，不修改仓库内 `data/`。
2. 提供 `SHINSEKAI_E2E_PI_CACHE_DIR` 执行 `pnpm test:e2e:desktop:agent` 可在离线命中 Pi 校验缓存的前提下跑通真实 Agent 抽屉闭环；未提供缓存时明确 `test.skip` 且不发起 GitHub 下载。
3. Windows 本地执行 `SHINSEKAI_E2E_TARGET=tauri pnpm test:e2e:desktop` 成功通过 WebView2 CDP 驱动真实 `shinsekai.exe` 完成独立 `/chat-stage` 窗口的页内 `closeChatSurface` 与原生 `CloseRequested`（含 `/api/chat/close` 失败注入）验证与回收。
4. 使用至少一套真实云端 API Key 执行 `SHINSEKAI_E2E_AI_MODE=live pnpm test:e2e:desktop` 跑通核心对话、分支历史恢复与（可选）云端 TTS。
5. 仓库既有全部校验门禁通过：`pnpm format:check`、`pnpm lint:types`、`pnpm test`、`python -m pytest` 相关套、`cargo fmt --check` 与 `cargo test`；`.github/workflows/desktop-e2e.yml` 的 `bridge-e2e` 在 PR 上稳定绿灯且单次耗时目标 `< 5 分钟`。
