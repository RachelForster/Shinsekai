# 桌面端全栈 E2E 测试框架（API Key / 本地模拟双模式）实施计划

> **状态**：草案（待评审，尚未实施）
> **目标源码目录**：`frontend/e2e/desktop/`、`frontend/playwright.desktop.config.ts`、`frontend/src-tauri/src/{paths,lib,updater}.rs`、`frontend/src-tauri/Cargo.toml`、`.github/workflows/desktop-e2e.yml`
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
2. **一套用例、双层 AI 后端（纯 API Key 协议）**：
   - **`fake` 模式（默认，0 费用、零抖动）**：内置本地零依赖 `FakeOpenAiServer`，完整响应真实生产适配器所调用的 `/v1/models`、`/v1/chat/completions`（含 SSE 流式）、`/v1/audio/speech`、`/v1/images/generations`，避免使用绕过 `LLMManager` 的 `ScriptedLiveBridgeNode`。
   - **`live` 模式（真 API Key 烟雾回归）**：通过环境变量注入云端服务商 API Key，执行结构化宽松断言，一键验证真实云端连通、对话、TTS、T2I / Vision 与 Agent 链路。
3. **对齐通用测试计划与现行路由**：核心黄金路径直接覆盖 `GENERAL_TEST_PLAN_zh-CN.md` 第 1、2、3、5、6、7 节，使用现行路由（`/settings/api`、`/settings/characters`、`/settings/backgrounds`、`/settings/templates`、`/chat` / `/chat-stage`）与稳定语义选择器。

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
    FIX -->|"X-Shinsekai-Bridge-Token"| API["bridgeClient.ts\n(后端配置与落盘断言)"]
    API --> BR
```

### 双宿主运行模式对比

| 维度 | `bridge` 宿主（默认） | `tauri` 宿主（Windows WebView2 CDP） |
| --- | --- | --- |
| **适用平台** | Windows / Linux / macOS | Windows（基于 WebView2 Chromium 内核） |
| **启动方式** | 自动选取空闲 `(P, P+1)` 端口对与随机 `authToken`，解析 Python（`SHINSEKAI_E2E_PYTHON` → `<repo>/runtime` → `python`），启动 `frontend_bridge.py --host 127.0.0.1 --port P --project-root <tmp> --frontend-dist frontend/dist --auth-token <token>`，轮询 `/api/health` 至 `200` | 带隔离 env 与 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=<cdp_port> --user-data-dir=<tmp>/webview2"` 拉起 `shinsekai.exe`，使用 `chromium.connectOverCDP` 连接，等待 `DesktopChrome` runtime 进入 `ready` |
| **凭据与页面接入** | 浏览器打开 `http://127.0.0.1:P/?shinsekai_bridge_token=<token>#/settings/api`，走同源 `createHttpPlatform` | 直接从已连接的 WebView `page.url()` 解析 Tauri 注入的 `shinsekai_bridge` 与 `shinsekai_bridge_token` 供 `bridgeClient` 使用 |
| **聊天舞台窗口** | 同页面路由切换至 `#/chat` | 通过 `browser.contexts()` / `page` 事件捕获 `desktop_open_chat_window` 创建的独立 `chat` WebviewWindow（`#/chat-stage`） |
| **数据与进程清理** | `POST /api/runtime/shutdown` 优雅停机 + 进程兜底强杀 + 删除临时 `projectRoot` | 优雅关闭 Tauri 主进程（Windows Job Object / 看门狗自动清理 Bridge 与聊天子进程）+ 删除临时目录 |
| **跨重启持久化验证** | `desktopSession.restart()` 保留同一个 `tempProjectRoot` 重启 Bridge 并刷新页面 | 同理保留 `tempProjectRoot` 重启 `shinsekai.exe` 并重连 CDP |

---

## 4. 纯 API Key 能力域盘点与双层 AI 后端设计

### 4.1 按 `config/specs/` 盘点各 AI 能力域的云端支持

| 能力域 | 规格事实源 | 纯 API Key 云端可用性 | E2E 处理策略 |
| --- | --- | --- | --- |
| **LLM** | `config/specs/llm.py` | 完整支持（DeepSeek、ChatGPT、Gemini、Claude、豆包、通义千问、硅基流动等） | **必测核心链路**：配置、连通检测、拉模型、模板生成、流式多轮对话与历史恢复。 |
| **TTS** | `config/specs/tts.py` | 完整支持（7 个 `managed_cloud`：`siliconflow-tts`、`openai-tts`、`qwen-tts`、`doubao-tts`、`minimax-tts`、`fish-audio-cloud`、`elevenlabs-tts`；其中 `openai-tts` 允许本机环回免 Key，且多个服务商支持复用 LLM Key） | **`fake` 模式必测**（走 `openai-tts` 指向 `FakeOpenAiServer`）；**`live` 模式按环境变量可选开启**。 |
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
3. `POST /v1/audio/speech`：返回合法的短静音 WAV 音频字节流（44 字节 RIFF 头 + PCM 帧），让 `ai/tts/adapters/openai_tts.py` 真正落盘音频文件、通过 `/api/media` 下发并触发前端播放完成回执。
4. `POST /v1/images/generations`：返回 `{"data":[{"b64_json":"<1x1-png-base64>"}]}`，让 `ai/t2i/adapters/openai_images.py` 跑完真实解码与落盘链路。
5. **请求记录器**：暴露 `getRequests()` / `reset()`，供测试精准断言“第二轮续聊确实携带了首轮历史上下文”、“保存的 API Key 与模型 ID 真正生效”。

### 4.3 Layer 2：真实 API Key 烟雾模式（`SHINSEKAI_E2E_AI_MODE=live`）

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
| `SHINSEKAI_E2E_PYTHON` | 否 | `bridge` 模式显式指定 Python 解释器路径 |
| `SHINSEKAI_E2E_TAURI_BIN` | 否 | `tauri` 模式显式指定 `shinsekai.exe` 路径 |

**防抖动断言准则（`live` 模式）**：
- 断言**协议与状态收敛**（连接测试成功、WS 收到 `dialog.end`、角色对白非空、状态收敛到 `idle`、落盘历史 JSON 同时包含 `user` 与 `assistant`、TTS 开启时媒体文件 HTTP 200 且字节数 `> 0`）。
- **禁止**在 `live` 模式下断言模型生成的具体自然语言文案，防止大模型输出随机性导致假红。

---

## 5. Tauri 桌面壳最小测试隔离钩子（Rust 改动规范）

经排查 `frontend/src-tauri/src/`，现有代码已支持 `SHINSEKAI_PROJECT_ROOT` 与 `SHINSEKAI_BRIDGE_PORT`，仅存在 3 处阻碍桌面端隔离自动化的硬编码点。计划以**极小、严格 opt-in（默认全关）、零用户行为变化**的方式补充环境变量钩子：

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

---

## 6. 新增文件规划与体积预算

严格遵循 `AGENTS.md` §5（每个源码文件 `<= 500` 行）与 §6（命名规范）：

| 文件路径 | 预计行数 | 职责 |
| --- | --- | --- |
| `frontend/playwright.desktop.config.ts` | ~70 | 桌面全栈 Playwright 配置（`workers: 1`、超时、环回 `NO_PROXY`、失败 trace/截图） |
| `frontend/e2e/desktop/fakeOpenAiServer.ts` | ~220 | 本地 Fake OpenAI-compatible Server（models / chat SSE & JSON / audio speech / images） |
| `frontend/e2e/desktop/providerEnv.ts` | ~140 | `fake` / `live` 双模式环境变量解析、校验与配置构建 |
| `frontend/e2e/desktop/bridgeClient.ts` | ~130 | 带 `X-Shinsekai-Bridge-Token` 的后端 HTTP 断言与清理封装 |
| `frontend/e2e/desktop/desktopHarness.ts` | ~320 | `bridge` 与 `tauri`（CDP）双宿主生命周期管理、临时目录隔离与 `restart()` |
| `frontend/e2e/desktop/fixtures.ts` | ~160 | Playwright `test`/`expect` 扩展 Fixture、弹窗预置与控制台错误收集 |
| `frontend/e2e/desktop/01-api-setup-persistence.spec.ts` | ~130 | API 配置、连通/模型拉取、保存与跨重启持久化 |
| `frontend/e2e/desktop/02-asset-packages-roundtrip.spec.ts` | ~140 | `.char` / `.bg` 导出、UI 重新导入与 `/api/media` 资源校验 |
| `frontend/e2e/desktop/03-chat-lifecycle-and-tts.spec.ts` | ~200 | 模板启动真实聊天、流式回复、云端 TTS 播放、历史落盘与重载续聊 |
| `frontend/e2e/desktop/04-cloud-capabilities-smoke.spec.ts` | ~130 | 云端 T2I 与桌面 Agent 助手抽屉烟雾用例 |
| `frontend/e2e/desktop/05-tauri-shell-smoke.spec.ts` | ~110 | Tauri 桌面壳标题栏、runtime ready、独立 `chat` 窗口生命周期（仅 `tauri` 模式运行） |

---

## 7. 黄金路径测试用例设计（与通用测试计划映射）

| Spec 文件 | 对应 `GENERAL_TEST_PLAN_zh-CN.md` | 核心操作步骤 | `fake` 模式断言 | `live` 模式断言 |
| --- | --- | --- | --- | --- |
| `01-api-setup-persistence` | §1 新用户最小设置、§7 配置持久化与重启恢复 | 打开 `/#/settings/api` → 填写云端 LLM（Provider/URL/Key/Model）→ 点击「测试连接」与「获取模型列表」→ 配置云端 TTS → 保存 → 执行 `desktopSession.restart()` → 刷新回读 | Fake Server 收到 `/v1/models` 与探测请求；重启后 UI 与 `/api/config` 字段完全一致 | 连通提示成功、模型列表非空或无报错；重启后 UI 与 `/api/config` 保留已保存配置 |
| `02-asset-packages-roundtrip` | §2 角色包导入导出、§3 背景包导入导出 | 经 Bridge 导出内置角色 `.char` 与背景 `.bg` → 在 `/#/settings/characters` 与 `/#/settings/backgrounds` 通过 `<input type="file">` 导入 → 校验列表与媒体接口 | 角色/背景数递增、媒体路径无 `\`、`/api/media` 返回 `200` 且内容非空 | 同 `fake` 模式（无外部 AI 依赖） |
| `03-chat-lifecycle-and-tts` | §5 聊天模板与启动聊天、§6 聊天记录保存与恢复 | 打开 `/#/settings/templates` → 选择角色与背景启动聊天 → 发送首轮消息等待回复完成 → 关闭会话 → 重新加载上次历史并发送第二轮消息 | 真实 `main.py` 经 Fake Server 完成 SSE 流式输出与 WAV TTS 合成；历史 JSON 落盘完整；第二轮请求体包含第一轮历史 | 状态收敛至 `idle`、两轮均有非空角色对白、TTS 开启时生成有效音频文件、历史 JSON 完整落盘且恢复后可续聊 |
| `04-cloud-capabilities-smoke` | §8 插件与工具基础检查（及云端多模态） | 打开 Agent 助手抽屉发一条简单查询；可选触发一次云端 T2I 生成 | Agent 任务状态收敛至完成且返回 Fake 文本；T2I 适配器成功落盘 PNG | 仅在提供对应环境变量时运行，断言任务完成且结果非空 |
| `05-tauri-shell-smoke` | §10 桌面壳与多窗口集成 | 仅 `SHINSEKAI_E2E_TARGET=tauri` 运行：检查标题栏、`desktop_runtime_state` 为 `ready`、启动聊天弹出独立 `chat` 窗口、关闭 `chat` 窗口后会话优雅结束 | 主窗口与 `chat` 窗口均成功挂载且带有效 Bridge Token；关闭 `chat` 窗口后 `/api/chat/snapshot` 回归空闲且主窗口仍可交互 | 同 `fake` 模式 |

---

## 8. 脚本入口、CI 编排与分阶段 PR 路线

### 8.1 `frontend/package.json` 入口脚本

- `test:e2e:desktop`：`playwright test --config playwright.desktop.config.ts`（默认 `bridge` + `fake`，开箱即跑）
- `test:e2e:desktop:live`：以 `SHINSEKAI_E2E_AI_MODE=live` 运行（消费环境变量中的云端 API Key）
- `test:e2e:tauri`：以 `SHINSEKAI_E2E_TARGET=tauri` 运行（Windows WebView2 CDP）

### 8.2 CI 工作流规划（`.github/workflows/desktop-e2e.yml`）

1. **`bridge-e2e`（PR & `main` push 自动运行，0 费用）**：
   - 运行环境：`ubuntu-latest`（Python 3.10 + Node 20 + pnpm 9 + Playwright Chromium）。
   - 安装 `requirements-runtime-core.txt` → 构建 `frontend/dist` → 执行 `pnpm test:e2e:desktop`（`bridge` + `fake`）。
   - 失败时自动上传 `frontend/test-results/`（含 Playwright `trace.zip` 与截图）供排障。
2. **`live-api-e2e`（仅 `workflow_dispatch` 手动触发，面向 RC / 发版前）**：
   - 接受 `llm_provider`、`llm_model`、`tts_provider` 等手动输入参数，密钥从 GitHub Actions Secrets 读取（`SHINSEKAI_E2E_LLM_API_KEY` 等）。
   - 仅运行 `live` 烟雾集，避免在常规 PR 上消耗 API 额度或暴露外部服务波动风险。
3. **`tauri-windows-e2e`（阶段 3 可选接入 `workflow_dispatch` / RC）**：
   - 在 `windows-latest` 上使用构建好的带 `e2e-devtools` 特征的 Tauri 包运行 `SHINSEKAI_E2E_TARGET=tauri`。

### 8.3 分阶段实施路线（推荐按 PR 拆分）

- **PR 1（本 PR）**：落地架构与实施计划文档 `docs/releases/DESKTOP_E2E_TEST_PLAN_zh-CN.md` 并更新 `docs/README.md` 索引，先对齐方案边界与 CI 策略。
- **PR 2（核心底座 + Bridge/Fake 自动化进 CI）**：
  - 落地 `playwright.desktop.config.ts`、`fakeOpenAiServer.ts`、`providerEnv.ts`、`bridgeClient.ts`、`desktopHarness.ts`（先含 `bridge` 宿主）、`fixtures.ts`。
  - 落地 `01`、`02`、`03` 三条核心黄金路径用例与 `test:e2e:desktop` 脚本。
  - 接入 `.github/workflows/desktop-e2e.yml` 的 `bridge-e2e` Job。
- **PR 3（Windows Tauri CDP 宿主 + 真 API Key 烟雾）**：
  - 合入 `src-tauri` 3 个最小隔离钩子与 `e2e-devtools` feature 及对应 Cargo 单元测试。
  - 补全 `desktopHarness.ts` 的 `tauri`（CDP）驱动与 `04-cloud-capabilities-smoke`、`05-tauri-shell-smoke`。
  - 补齐 `live-api-e2e` 手动 workflow 与 `GENERAL_TEST_PLAN_zh-CN.md` 自动化对照说明。
- **PR 4（后续可选收尾）**：评估并清理/迁移 `frontend/e2e_cuj_test/` 中的陈旧 `test.skip` 占位与失效旧路由引用。

---

## 9. 风险与缓解措施

| 风险 | 影响 | 缓解措施 |
| --- | --- | --- |
| **Tauri 受管 Python 运行时硬约束** | `python_probe.rs` 仅探测 `<source_root>/runtime`，本地若未跑 `pnpm prepare:runtime` 则 `tauri` 模式启动失败 | 在 `desktopHarness.ts` 启动前显式预检 `<repo>/runtime` 并输出清晰指引（`pnpm prepare:runtime`）；`bridge` 模式不受此限制，可直接复用任意 Python / conda 环境。 |
| **原生文件选择对话框无法被 Playwright 操作** | `tauri-plugin-dialog` 阻塞文件导入导出自动化 | 导入测试统一通过页面 DOM `<input type="file">` 触发（跳过原生弹窗）；导出校验通过 Bridge API / 落盘文件路径断言，避免点击系统文件对话框。 |
| **首次启动弹窗干扰（Onboarding / FeatureHighlights / Update）** | 干净目录进入页面后自动跳转 `/settings/onboarding` 或弹出新功能提示/更新框 | `fixtures.ts` 通过 `addInitScript` 预置 `shinsekai-onboarding-seen` 与 `shinsekai-feature-highlights-seen`；Tauri 侧通过 `SHINSEKAI_E2E_DISABLE_UPDATE_CHECK=1` 禁用更新检查；需要专门测试 Onboarding 时可单用例关闭预置。 |
| **并发与端口冲突 / 僵尸子进程** | `frontend_bridge.py` 或 `main.py` 残留导致下次运行失败 | 强制 `workers: 1`；动态分配空闲 `(P, P+1)` 端口对；`afterAll`/`afterEach` 中先调用 `/api/runtime/shutdown` 再做进程树清理；Tauri 在 Windows 下由 Job Object 兜底销毁子进程。 |
| **真实 API Key 泄露或账单超支** | 日志打印密钥或 PR 触发高频调用 | `live` 模式严禁在普通 PR 自动触发；禁止在断言/日志/trace 中打印 API Key；CI 仅限 `workflow_dispatch` + 廉价快模型 + `timeout` 上限保护。 |
| **UI 文案随三语或版本微调导致选择器脆断** | E2E 频繁假红 | 优先使用稳定 `id`、ARIA role、结构化类名或在必要关键表单控件补充少量语义 `data-testid`，避免依赖 `.field-row` 下标。 |

---

## 10. 验收标准（Definition of Done）

待后续代码 PR（PR 2 / PR 3）落地时，需满足以下全部条件：
1. 本地执行 `pnpm build && pnpm test:e2e:desktop` 在干净临时目录下 **100% 通过**，零残留进程与临时文件，不修改仓库内 `data/`。
2. Windows 本地执行 `SHINSEKAI_E2E_TARGET=tauri pnpm test:e2e:desktop` 成功通过 WebView2 CDP 驱动真实 `shinsekai.exe` 完成双窗口聊天与关闭回收。
3. 使用至少一套真实云端 API Key 执行 `SHINSEKAI_E2E_AI_MODE=live pnpm test:e2e:desktop` 跑通核心对话、历史恢复与（可选）云端 TTS。
4. 仓库既有全部校验门禁通过：`pnpm format:check`、`pnpm lint:types`、`pnpm test`、`python -m pytest` 相关套、`cargo fmt --check` 与 `cargo test`。
5. `.github/workflows/desktop-e2e.yml` 在 PR 上稳定绿灯且单次运行耗时控制在合理范围（目标 `< 5 分钟`）。
