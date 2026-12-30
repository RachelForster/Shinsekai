# Shinsekai 全局系统架构总览与基础设施复用速查

> **状态**：生效（全仓库最高层设计基准；AI Agent 与人类开发者动手改造前必读入口）
> **对应源码目录**：`sdk/`、`config/`、`core/`、`ai/`、`plugin_system/`、`application/`、`frontend_bridge_core/`、`frontend/`（React + Tauri 2 Rust + Android Kotlin/Chaquopy）、`main.py`、`frontend_bridge.py`、`webui_react.py`、`mobile_bridge.py`
> **单一事实源（SSOT）**：
> - 分层依赖与目录红线：[`PROJECT_STRUCTURE.md`](../PROJECT_STRUCTURE.md)、[`AGENTS.md`](../../AGENTS.md)
> - 配置模型与 Provider 规格：`config/models/`（`config.models.sync`）、`config/specs/`（`config.specs.sync`）
> - 跨端前端平台契约：`frontend/src/shared/platform/{types.ts,platform.ts,runtimeTarget.ts}`
> **关联架构守卫测试**：`test/unit/architecture/*.py`（10 组 Python AST/契约守卫）、`frontend/src/test/architecture/*.test.ts`（2 组前端边界守卫）

---

## 1. 核心职责与非目标（Non-goals）

### 核心职责

1. **统一五端运行形态的架构心智模型**：阐明 Desktop Tauri、Web Bridge、Android 内嵌 Python、Standalone 浏览器离线（含 Bilibili Toy）与 LAN / Iroh P2P 远程伴聊如何共享同一套分层契约、生成式单一事实源与前端 `ShinsekaiPlatform` 抽象。
2. **面向 AI Agent 与开发者的防重复造轮子入口**：提供按常见开发需求索引的**「既有基础设施与复用速查表」**，把每个需求直接指向现成 Port / Store / Registry / Helper 及对应专题设计文档。
3. **固化不可妥协的全局不变量**：单向 DAG 依赖、零直接 `data/` 文件 I/O、Provider/配置/Prompt/UI 各自单一事实源、播放已听结算与最小权限隔离。

### 非目标（Non-goals）

- **本文不展开单子系统算法或表单字段细节**：各领域内部状态机与接口契约归属对应专题文档（见 §5 模块文档导航矩阵）。
- **不维护历史迁移进度**：历史目录迁移与前期审计已归档在 [`PROJECT_STRUCTURE_MIGRATION.md`](PROJECT_STRUCTURE_MIGRATION.md) 及对应归档文档中。

---

## 2. 分层全景与五种运行形态复用机制

### 2.1 全局分层拓扑

```mermaid
flowchart TD
    subgraph MODES["五种运行形态入口"]
        M1["1. Desktop Tauri\nRust 壳 + 受管 Python Bridge + main.py 子进程"]
        M2["2. Web Bridge\nwebui_react.py / frontend_bridge.py + 浏览器"]
        M3["3. Android 内嵌 Python\nTauri Android + Chaquopy 3.13 + mobile_server.py + 守护线程聊天"]
        M4["4. Standalone 浏览器离线 / Toy\n纯前端 IndexedDB + vfs:// + 浏览器直连 AI"]
        M5["5. LAN / Iroh P2P 远程伴聊\nLAN 临时监听 或 Rust QUIC P2pHost <-> P2pClient LocalProxy"]
    end

    subgraph FE["统一 React + TypeScript 前端 (frontend/src/)"]
        Shell["app -> features (25) -> entities (19) + 隔离 modules/character-visual"]
        Plat["shared/platform/ (ShinsekaiPlatform 24 端口)"]
        Gen["只读生成 SSOT: generatedProviderSpecs / generatedConfig* / generatedTemplateLocales"]
    end

    subgraph PY["统一 Python 分层后端 (严格 DAG)"]
        Bridge["frontend_bridge_core/ (HTTP 25组路由 + ChatStreamService WS + 四级鉴权)"]
        App["application/ (用例编排 / AppStores / Chat DAG Runtime / Agent / Remote)"]
        Domains["ai/ (LLM/Memory/Knowledge/TTS/ASR/T2I/Vision/Perception/Agent/Tools)\nplugin_system/ (宿主插件平台)\ncore/ (Storage/Packaging/Adapters/Document/Messaging/VectorStore/Story/Usage)\nconfig/ (models + specs SSOT)"]
        SDK["sdk/ (稳定公共契约 / adapters / host 原语 / exception / chat_ui_theme / agent)"]
    end

    M1 --> Shell
    M2 --> Shell
    M3 --> Shell
    M4 --> Shell
    M5 --> Shell
    Shell --> Plat
    Gen --> Plat
    Gen --> Shell

    Plat -- "createHttpPlatform (形态 1/2/3/5)" --> Bridge
    Plat -. "createStandalonePlatform (形态 4, 无 Python)" .-> Gen
    Bridge --> App --> Domains --> SDK
```

### 2.2 五种运行形态对照表

| 运行形态 | 入口与容器 | 传输与前端适配 | 聊天执行与存储复用 | 平台裁剪边界 |
| --- | --- | --- | --- | --- |
| **1. Desktop Tauri** | `frontend/src-tauri/src/lib.rs` (`#[cfg(desktop)]`) 拉起受管 `frontend_bridge.py` | `shinsekai://` 协议加载前端 → `createHttpPlatform(127.0.0.1:P, token)` + Viewer WS (`P+1`) | 独立 `main.py` 子进程（WS `role=producer`）+ `AppStores`（YAML + `shinsekai.db` + 独立向量/会话库） | 完整能力（含本地模型、插件、Agent Pi、屏幕感知、托盘、Updater、Iroh P2P Host）。 |
| **2. Web Bridge** | `webui_react.py` 或 `frontend_bridge.py` | 同源 HTTP/WS → `createHttpPlatform` | 复用与 Desktop 完全相同的 `frontend_bridge_core` + `application` + `main.py` 子进程栈 | 无 Tauri 原生窗口控制、系统托盘与官方二进制 Updater。 |
| **3. Android 内嵌 Python** | Tauri Android + Kotlin `MainActivity.kt` 启动 Chaquopy 3.13 → `mobile_bridge.start_bridge_server()` | Rust 注入 `?shinsekai_bridge=http://127.0.0.1:<port>` → 复用同一 `createHttpPlatform` | `mobile_server.py` + 守护线程 `in_process_chat.py` 运行完整 `StreamingChatSession` + `SqliteSessionStore` | 由 `test_mobile_boundary.py` 锁定零原生依赖（`NoopMemoryRepository`、8 个 HTTP/云端 TTS、跳过插件与本地感知）。 |
| **4. Standalone 离线 / Toy** | `pnpm build:toy`（`VITE_SHINSEKAI_STANDALONE="true"`）或未连桥的移动端 | `createStandalonePlatform({ target })`（无 Python 进程） | 浏览器 IndexedDB（5 表）+ `vfs://` + 客户端 `.char`/`.bg` 编解码 + 浏览器直连 LLM/云端 TTS；复用 3 份 Python 生成的 SSOT JSON/TS | 零后端依赖，支持 Bilibili Toy 云存档同步（`ToyCloudCheckpointBridge`）。 |
| **5. LAN & Iroh P2P 远程** | PC 端 `MobileAccessTransport`（LAN）或 Rust `P2pHost`（QUIC ALPN `/shinsekai/p2p/1`）；手机端 `P2pClient` + `LocalProxy` | 手机端接入本地 `127.0.0.1:<ephemeral>` 环回代理（或局域网 URL）→ **仍复用 `createHttpPlatform`** | 完整复用 PC 端 Python 后端、记忆、本地 TTS 与插件；`remote-pc` 在 Android 上自动优先于本地 Chaquopy 桥 | 桌面 Master Token 不离主机（Sentinel 替换），远程端禁止访问 `/api/remote*`。 |

---

## 3. 既有基础设施与复用速查表（防重复造轮子）

动手编码前，先按你的需求在此表定位唯一应复用的抽象——**切勿绕过既有设施重造第二套实现**：

| 常见开发需求 | 必须复用的既有抽象（SSOT / Port / Store / Registry） | 所在位置 | 详细文档 |
| --- | --- | --- | --- |
| **解析 `data/` 路径或原子写文件** | `StorageLayout(project_root)` + `sdk/host/path_utils.py` + `sdk/host/file_io.py:durable_rename` | `core/storage/layout.py`、`sdk/host/` | [统一存储规范](STORAGE_ARCHITECTURE_PLAN_zh-CN.md) |
| **读写全局配置或实体目录** | `FileDocumentStore` / `SqliteEngine` / `CharacterCatalogPort` / `BackgroundCatalogPort` / `EffectCatalogPort`（单测用 `InMemory*`） | `sdk/adapters/storage.py`、`core/storage/`、`application/runtime/stores.py` | [统一存储规范](STORAGE_ARCHITECTURE_PLAN_zh-CN.md) |
| **新增/调整 AI Provider 规格** | 只改 `config/specs/{llm,tts,asr,t2i,vision}.py` + `python -m config.specs.sync`；前端只经 `providerSpecs.ts` 读取 | `config/specs/`、`frontend/src/shared/config/providerSpecs.ts` | [配置与 Provider 规格](CONFIG_AND_PROVIDER_SPECS_zh-CN.md) |
| **新增持久化配置字段/阈值** | 修改 `config/models/*.py` + `python -m config.models.sync`；前端经 `configDefaults.ts` / `generatedConfigTypes.ts` 消费 | `config/models/`、`frontend/src/shared/config/` | [配置与 Provider 规格](CONFIG_AND_PROVIDER_SPECS_zh-CN.md) |
| **注册可插拔后端适配器** | `AdapterRegistry[T]` + `@builtin_adapter` + `discover_builtin_adapters()` + `filter_kwargs_for_ctor()` | `core/adapters/`、`config/providers/extra_kwargs.py` | [配置与 Provider 规格](CONFIG_AND_PROVIDER_SPECS_zh-CN.md) |
| **编写/修改内置 Prompt** | `ai/llm/template/catalog/{zh_CN,en,ja}/*.yaml` + `Section`/`I18nSection`/`TextSection`/`PromptSpec` + `sync_standalone` | `ai/llm/template/` | [Prompt 与 i18n 规范](PROMPT_AND_I18N_ARCHITECTURE_PLAN_zh-CN.md) |
| **注入会话上下文块** | `context_blocks.py` 与标准 ASCII 哨兵头（`[Shinsekai:memory]` / `knowledge` / `outfit` / `relation` / `state` / `tasks` / `playback`） | `ai/llm/template/session/context_blocks.py` | [Prompt 与 i18n 规范](PROMPT_AND_I18N_ARCHITECTURE_PLAN_zh-CN.md) |
| **抛业务错误或上报任务进度** | `AppError(error_code, params)` / `DownloadError` / `ProgressSnapshot(titleKey/messageKey/errorCode)` + 前端 `formatPlatformError` | `sdk/exception/types.py`、`frontend/src/shared/platform/errors.ts` | [Prompt 与 i18n 规范](PROMPT_AND_I18N_ARCHITECTURE_PLAN_zh-CN.md) |
| **新增前端 UI 文案或配置表单** | `shared/i18n/messages/{zh_CN,en,ja}/`（18 切片）+ `domainLabels.ts` + `SchemaDrivenForm` | `frontend/src/shared/{i18n,ui}/`、`entities/config/schema.ts` | [前端架构](FRONTEND_ARCHITECTURE_zh-CN.md) |
| **新增 Bridge HTTP 接口或媒体 URL** | 声明式 `Router` / `Route`（`routes/*_routes.py`）+ `BridgeResourceUrls.media_url()` / `avatar_url()` + `application/` `verb_noun.py` | `frontend_bridge_core/routes/`、`resource_urls.py` | [Bridge、桌面壳与远程](BRIDGE_DESKTOP_AND_REMOTE_ACCESS_zh-CN.md) |
| **发起主动对话或处理回合取消** | `ChatTurnService.schedule_turn()` + `CancelToken` (`current_cancel_token`) + `PlaybackSettlement` 最终结算 | `core/messaging/chat_turn_service.py`、`application/runtime/` | [聊天运行时与 DAG](../chat/CHAT_RUNTIME_AND_WORKFLOW_zh-CN.md) |
| **扩展会话伴聊逻辑或导演决策** | `BaseSessionCapability` / `TurnContextProvider`；两阶段导演 `@director_input` / `@director_output` | `application/chat/capabilities/`、`application/chat/dialog_media/director/` | [聊天舞台与伴聊](../chat/CHAT_STAGE_AND_COMPANION_DESIGN_zh-CN.md) |
| **调用 LLM / 计量用量 / 新增工具** | `create_llm_adapter()`（自动计量）+ `with usage_feature(...)`；`@tool(..., effects=...)` + `sdk/host/llm_runtime.py` | `ai/llm/registry.py`、`sdk/adapters/usage.py`、`ai/tools/` | [LLM 引擎与工具](../chat/LLM_ENGINE_AND_TOOLS_zh-CN.md) |
| **新增语义检索或资料/记忆存储** | `SqliteHybridStore`（`StaticVectorStorePort` 新开 `namespace`）+ 共享 `get_shared_onnx_embedder()` | `core/vector_store/`、`ai/memory/` | [记忆与知识库](../ai/MEMORY_AND_KNOWLEDGE_ARCHITECTURE_zh-CN.md) |
| **下载本地模型或管理 pip/PyTorch** | `core/model_assets/`（带进度/哈希/镜像）+ `core/runtime_env/` + `sdk/host/process_guard.py:ManagedProcessRegistry` | `core/model_assets/`、`core/runtime_env/`、`sdk/host/` | [语音与模型资产](../ai/SPEECH_AND_MODEL_ASSETS_zh-CN.md) |
| **扩展长文档演出或自定义玩法模式** | `core/document/` + `sdk/session_behavior.py:BaseSessionBehavior` + `BehaviorStateStore` + `SpeculativePrefetchCoordinator` | `core/document/`、`sdk/session_behavior*.py`、`application/session_behavior/` | [文档底座与行为 SDK](DOCUMENT_STAGE_AND_BEHAVIOR_SDK_PLAN_zh-CN.md) |
| **接入多形态角色形象或资产打包** | `ModelAssetAdapter` + `modules/character-visual/`（仅经 `index.ts` 使用）+ `core/packaging/{zip_io,*_package}.py` | `core/media/avatar/`、`modules/character-visual/`、`core/packaging/` | [多形态角色设计](../avatar/CHARACTER_AVATAR_HIGH_LEVEL_DESIGN_zh-CN.md) |
| **管理子进程树或防止 SSRF** | `ManagedProcessRegistry`（Python）/ `process_guard.rs` JobObject（Rust）；`sdk/host/url_safety.py:open_public_http_stream` | `sdk/host/`、`frontend/src-tauri/src/` | [Bridge、桌面壳与远程](BRIDGE_DESKTOP_AND_REMOTE_ACCESS_zh-CN.md) |
| **区分桌面与移动端能力边界** | Python：`sdk/desktop_only.py`（`is_mobile()` / `__desktop_only__ = True`）；前端：`runtimeTarget.ts:isDesktopOnlyFeaturesHidden()` | `sdk/desktop_only.py`、`frontend/src/shared/platform/runtimeTarget.ts` | [Android 内嵌 Python](../android/ANDROID_EMBEDDED_CHAT_RUNTIME_PLAN_zh-CN.md) |

---

## 4. 必须遵守的全局设计红线（Do / Don't）

### 必须遵守（Do）

- **改动前先核查守卫测试**：任何跨层、配置、Prompt、i18n、移动端或形象模块变更，提交前运行 `python -m pytest test/unit/architecture/ test/unit/ai/llm/template/` 与前端 `pnpm test`、`pnpm lint:types`、`pnpm format:check`。
- **保持同步产物零漂移**：改动 `config/specs/`、`config/models/` 或 `ai/llm/template/catalog/` 后分别执行 `config.specs.sync`、`config.models.sync`、`ai.llm.template.sync_standalone` 并用 `--check` 核验。
- **控制单文件体积 `<= 500` 行**：按内聚职责拆分，不建 `utils.py` / `helpers.py` / `foo_part1.py`。
- **代码与文档同 PR 演进**：发生实质架构或契约变更时，同步更新对应模块设计文档，并保持 `docs/README.md` 与 `AGENTS.md` 索引同步。

### 常见反模式（Don't）

- **不要**往 `test_import_boundaries.py`、`test_i18n_boundaries.py` 或 `i18nHardcodeBoundary.test.ts` 的已清零白名单新增例外。
- **不要**在 `frontend/`、`standalone/` 或业务模块中复制第二份 Provider 列表、默认 URL、感知阈值或错误翻译表。
- **不要**绕过 `ChatTurnService` / `PlaybackSettlement` 直接写入会话历史、提交角色心情或触发长期记忆提取。
- **不要**在 `application/` 中出现 `service.py`、`manager.py`、`helpers.py`、`utils.py`，或直接返回 `/api/...` URL。

---

## 5. 全仓库模块设计文档导航

| 领域 | 权威设计文档 |
| --- | --- |
| **目录结构与依赖边界** | [`PROJECT_STRUCTURE.md`](../PROJECT_STRUCTURE.md) |
| **配置模型、Provider 规格与适配器注册** | [`CONFIG_AND_PROVIDER_SPECS_zh-CN.md`](CONFIG_AND_PROVIDER_SPECS_zh-CN.md) |
| **统一存储与资产打包** | [`STORAGE_ARCHITECTURE_PLAN_zh-CN.md`](STORAGE_ARCHITECTURE_PLAN_zh-CN.md) |
| **Prompt 与全栈 i18n** | [`PROMPT_AND_I18N_ARCHITECTURE_PLAN_zh-CN.md`](PROMPT_AND_I18N_ARCHITECTURE_PLAN_zh-CN.md) |
| **前端与跨端 Platform Adapter** | [`FRONTEND_ARCHITECTURE_zh-CN.md`](FRONTEND_ARCHITECTURE_zh-CN.md) · [`UI_STYLE_GUIDE_zh-CN.md`](UI_STYLE_GUIDE_zh-CN.md) |
| **Bridge、Tauri 桌面壳与 Iroh P2P 远程** | [`BRIDGE_DESKTOP_AND_REMOTE_ACCESS_zh-CN.md`](BRIDGE_DESKTOP_AND_REMOTE_ACCESS_zh-CN.md) |
| **文档舞台底座与 `SessionBehavior` SDK** | [`DOCUMENT_STAGE_AND_BEHAVIOR_SDK_PLAN_zh-CN.md`](DOCUMENT_STAGE_AND_BEHAVIOR_SDK_PLAN_zh-CN.md) |
| **聊天运行时与 DAG 工作流** | [`../chat/CHAT_RUNTIME_AND_WORKFLOW_zh-CN.md`](../chat/CHAT_RUNTIME_AND_WORKFLOW_zh-CN.md) |
| **LLM 对话引擎、格式、工具与用量计量** | [`../chat/LLM_ENGINE_AND_TOOLS_zh-CN.md`](../chat/LLM_ENGINE_AND_TOOLS_zh-CN.md) |
| **聊天舞台、伴聊能力与回放导出** | [`../chat/CHAT_STAGE_AND_COMPANION_DESIGN_zh-CN.md`](../chat/CHAT_STAGE_AND_COMPANION_DESIGN_zh-CN.md) |
| **长期记忆与知识库** | [`../ai/MEMORY_AND_KNOWLEDGE_ARCHITECTURE_zh-CN.md`](../ai/MEMORY_AND_KNOWLEDGE_ARCHITECTURE_zh-CN.md) |
| **语音（TTS / ASR）与本地模型资产** | [`../ai/SPEECH_AND_MODEL_ASSETS_zh-CN.md`](../ai/SPEECH_AND_MODEL_ASSETS_zh-CN.md) |
| **实时屏幕感知与视觉管线** | [`../ai/PERCEPTION_AND_VISION_DESIGN_zh-CN.md`](../ai/PERCEPTION_AND_VISION_DESIGN_zh-CN.md) |
| **多形态角色与立绘媒体** | [`../avatar/CHARACTER_AVATAR_HIGH_LEVEL_DESIGN_zh-CN.md`](../avatar/CHARACTER_AVATAR_HIGH_LEVEL_DESIGN_zh-CN.md) |
| **通用 Agent（桌面助手与角色委托）** | [`../agent/AGENT_SYSTEM_DESIGN_zh-CN.md`](../agent/AGENT_SYSTEM_DESIGN_zh-CN.md) |
| **简化剧情模式** | [`../story/SIMPLE_STORY_NODES_zh-CN.md`](../story/SIMPLE_STORY_NODES_zh-CN.md) · [`../story/STORY_MODE_WORKSPACE_zh-CN.md`](../story/STORY_MODE_WORKSPACE_zh-CN.md) |
| **宿主插件平台与对外接口** | [`../plugins/PLUGIN_SYSTEM_ARCHITECTURE_zh-CN.md`](../plugins/PLUGIN_SYSTEM_ARCHITECTURE_zh-CN.md) · [`../plugins/PLUGIN_DEVELOPER_GUIDE.md`](../plugins/PLUGIN_DEVELOPER_GUIDE.md) · [`../plugins/HOST_AI_AND_PLUGIN_API_zh-CN.md`](../plugins/HOST_AI_AND_PLUGIN_API_zh-CN.md) |
| **AI 虚拟手机（Event Bus / Intent / 插件 App，RFC）** | [`../phone/VIRTUAL_PHONE_ARCHITECTURE_zh-CN.md`](../phone/VIRTUAL_PHONE_ARCHITECTURE_zh-CN.md) |
| **Android 内嵌 Python** | [`../android/ANDROID_EMBEDDED_CHAT_RUNTIME_PLAN_zh-CN.md`](../android/ANDROID_EMBEDDED_CHAT_RUNTIME_PLAN_zh-CN.md) |
