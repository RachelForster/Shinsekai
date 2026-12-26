# Shinsekai 项目结构与依赖边界

> **状态**：生效（现行目录结构与依赖边界基准）
> **对应源码目录**：全仓库顶层目录（`sdk/`、`config/`、`core/`、`ai/`、`plugin_system/`、`application/`、`frontend_bridge_core/`、`frontend/`、`tools/`、`scripts/`）
> **单一事实源（SSOT）**：
> - 依赖边界与目录规则：`test/unit/architecture/test_import_boundaries.py`
> - `config/` 子包与 500 行上限：`test/unit/architecture/test_config_layout_boundaries.py`
> - 前端独立模块边界：`frontend/src/test/architecture/characterVisualBoundaries.test.ts`
> **关联架构守卫测试**：`test/unit/architecture/*.py`、`frontend/src/test/architecture/*.test.ts`
> **历史迁移台账**：[`PROJECT_STRUCTURE_MIGRATION.md`](architecture/PROJECT_STRUCTURE_MIGRATION.md)（O1–O10 已完成归档）

本文定义长期稳定的目录职责、依赖方向与代码放置规则。全局五端运行形态与既有抽象速查见 [`SYSTEM_ARCHITECTURE_OVERVIEW_zh-CN.md`](architecture/SYSTEM_ARCHITECTURE_OVERVIEW_zh-CN.md)。

---

## 1. 总原则

- 按职责和稳定边界组织目录，不按历史入口或临时实现命名。
- `frontend_bridge_core/` 是接口适配层，只负责协议、鉴权、安全、路由和 DTO 转换。
- 跨领域用例和进程生命周期放在 `application/`，不写进 bridge 或通用 `core/`。
- `sdk/` 是插件与跨层共享的稳定公共契约，不能反向依赖宿主实现。
- `plugins/` 保存用户安装或本地开发插件；宿主插件平台源码放在 `plugin_system/`。
- `config/` 负责纯内存配置模型、Provider 规格 SSOT、环境变量与窄端口配置门面，不依赖 AI、存储引擎或界面实现。
- 持久化基础设施统一收口在 `core/storage/`（`StorageLayout` / `FileDocumentStore` / `SqliteEngine` / `stores/`）与 `core/packaging/`，禁止业务层直接读写 `data/`。
- 产品 UI 仅由 React + Tauri 承载；Qt 设置页、Qt 聊天窗和历史顶层 `llm/`、`asr/`、`tts/`、`t2i/`、`ui/`、`core/plugins/`、`core/runtime/` 已永久退役。

### 1.1 `core` 与 `application` 的边界模型

本项目中的 `core/` 不是“所有业务逻辑”的同义词，而是采用 **Host Capability + Use Case** 划分：

- **`core/`（Host Capability）**：可复用的宿主基础能力。回答“怎样完成一个有明确输入输出的动作”，不拥有当前会话、当前任务或整个应用的运行状态。
- **`application/`（Use Case / Process Owner）**：产品用例和流程所有者。回答“这次用户操作要按什么顺序调用哪些能力”，负责依赖装配、状态选择、任务进度、取消与生命周期。

依赖方向固定为 `application -> core`，不能反向。`core/` 不得通过动态导入、全局 runtime accessor 或接收宽 manager（如 `AppRuntime`、`BridgeState`、`llm_manager`）绕过边界；需要上层能力时仅接收针对当前动作的窄 `Protocol`、回调或值对象。

---

## 2. 依赖方向（严格 DAG）

```mermaid
flowchart TD
    FE["frontend / CLI\n(React + Tauri + Entrypoints)"]
    Bridge["frontend_bridge_core\n(HTTP/WS 传输、鉴权、路由)"]
    App["application\n(用例编排、会话与运行时生命周期)"]
    AI["ai\n(LLM/Memory/Knowledge/TTS/ASR/T2I/Vision/Perception/Agent/Tools)"]
    Plugin["plugin_system\n(宿主插件平台)"]
    Core["core\n(Host Capability、Storage、Packaging、Messaging、Document)"]
    Config["config\n(Pydantic 模型、Provider 规格 SSOT)"]
    SDK["sdk\n(公共契约、Protocol、Host 原语、异常、Theme Schema)"]

    FE --> Bridge
    Bridge --> App
    App --> AI
    App --> Plugin
    App --> Core
    App --> Config
    AI --> Core
    AI --> Config
    Plugin --> Core
    Plugin --> Config
    Core --> Config
    AI --> SDK
    Plugin --> SDK
    Core --> SDK
    Config --> SDK
    App --> SDK
```

| 来源 | 允许依赖 | 严格禁止 |
| --- | --- | --- |
| `sdk/` | 标准库、基础三方库、`sdk/` 内部 | `application/`、`ai/`、`config/`、`core/`、`plugin_system/`、`frontend_bridge_core/`、UI |
| `config/` | 标准库、Pydantic、`sdk/` | `ai/`、`application/`、`core/`、`frontend_bridge_core/`、`plugin_system/`、UI（含动态 `importlib` 绕过） |
| `core/` | 标准库、三方库、`config/`、`sdk/` | `application/`、`ai/`、`frontend_bridge_core/`、UI、宽应用对象；`core/story/` 须保持确定性且无资源/文件 I/O |
| `ai/` | `core/`、`config/`、`sdk/` | `application/`、`frontend_bridge_core/`、UI、已退役顶层 `llm`/`tts`/`asr`/`t2i` |
| `plugin_system/` | `core/`、`config/`、`sdk/` | `ai/`、`application/`、`frontend_bridge_core/`、UI |
| `application/` | `ai/`、`core/`、`config/`、`plugin_system/`、`sdk/` | `frontend_bridge_core/`、具体传输库（`http`/`socket`/`websocket`/`websockets`）、`webbrowser`、返回 `/api/...` URL |
| `frontend_bridge_core/` | `application/`、简单配置契约、传输工具 | `ai/`、`core/`、`plugin_system/`、`subprocess`、`tarfile`、`zipfile`、下载/解压/业务编排 |
| `frontend/` | 前端 `app -> features -> entities -> shared` 及独立 `modules/` | Python 业务实现、直接读写宿主机配置文件；`modules/character-visual` 禁止依赖 `app`/`features`/`entities`/`shared/platform`/`shared/desktop` |

> `test/unit/architecture/test_import_boundaries.py` 中 `ALLOWED_VIOLATIONS` 已清零并永久锁定，严禁新增任何例外。

---

## 3. 现行仓库目录结构

```text
Shinsekai/
  main.py                     # 聊天子进程装配入口 (<= 150 行)
  frontend_bridge.py          # HTTP/WS Bridge CLI 入口与运行时依赖自检
  webui_react.py              # 源码模式浏览器 Web Bridge 启动器
  mobile_bridge.py            # Android Chaquopy 内嵌 Python 入口

  frontend/
    src/
      app/                    # 路由、Providers、响应式 AppShell、avatarFormats 发现根
      entities/               # 19 个领域仓储/模型/配置表单 Schema
      features/               # 25 个业务域页面与控制器 (chat-stage、api-settings 等)
      modules/
        character-visual/     # 独立隔离的多形态形象渲染模块 (static/l2d/mmd/vrm)
        subscription-usage/   # 任务助手的套餐和用量：只负责显示，设置页、会话界面和独立窗口共用
      shared/                 # platform(http/standalone/p2p)、ui、theme、i18n、config、desktop、plugin
    src-tauri/
      src/                    # Tauri 2 Rust 壳 (runtime/、project_root/、p2p/、bridge、tray、updater)
      android/                # Android Gradle / Chaquopy 3.13 / Kotlin 宿主覆写

  frontend_bridge_core/
    routes/                   # 声明式 Router 与 25 组领域路由
    transport/                # WS 客户端、进程内移动端聊天、LAN 伴聊、Agent/Knowledge HTTP 适配

  application/
    agent/                    # 通用 Agent 服务、execution(quick/deep)、permissions、delegation
    ai_gateway/               # 宿主 AI 网关用例 (/api/ai/*)
    backgrounds/              # 背景管理用例
    character_relation/       # 人物关系图谱原子操作用例
    characters/               # 角色管理、设定生成、sprite/ 立绘流水线、voice/pipeline/ 语音准备
    chat/                     # host/、runtime/、capabilities/、dialog_media/、presentation/、history/、
                              # stage_events/、templates/、delegation/、export_vn/
    diagnostics/              # 日志快照与诊断包
    documents/                # 内容寻址文档引用计数回收 (GC)
    effects/                  # 特效资源与配置用例
    knowledge/                # 资料库导入、检索范围与聊天钩子
    localization/             # 角色字段 AI 翻译用例
    media/                    # 媒体自动标注等跨领域能力
    memory/                   # 长期记忆管理、提取、导出与合并用例
    model_assets/             # 本地模型/TTS 资产下载与缓存用例
    model_providers/          # 模型 Provider 探活、模型列表与默认配置用例
    novel_theater/            # 内置小说剧场 SessionBehavior 与文档绑定启动
    perception/               # 实时屏幕感知会话、隐私策略 (privacy/) 与预检
    plugins/                  # 插件目录、安装(R2/GitHub)、更新、发布、工具线程与行为枚举
    reminders/                # 定时日程、重复规则与投递状态管理
    remote/                   # 配对 URI 校验、二维码载荷与已配对设备管理
    runtime/                  # AppStores、ApplicationServices、workflow、workers、playback_settlement、
                              # turn_cancel、line_order、audio_playback_controller、bridge_lifecycle
    session_behavior/         # SessionBehavior 能力管线、HostSessionRuntimePort、SpeculativePrefetch
    story/                    # 简化剧情生成、分支状态、编辑器、删除事务与 StoryPromptHooks
    usage/                    # 用量汇总、价格表与余额查询用例
    mcp.py                    # MCP 服务连接与工具合并用例

  config/
    models/                   # 纯内存 Pydantic 模型 + config.models.sync
    specs/                    # 内置 AI Provider 单一事实源 (llm/tts/asr/t2i/vision) + config.specs.sync
    providers/                # 运行时端点、凭据、二级模型特性路由与构造参数过滤
    character_ops/            # 角色线程安全变更与两阶段前缀迁移
    background_ops/           # 背景线程安全变更
    env/                      # FeatureFlag (fail-closed)、镜像与代理环境变量
    sprites/                  # 立绘指纹、服装分组、口型包清单与语音归一化
    backend_port.py           # ConfigBackendPort 窄持久化协议
    config_manager.py         # 兼容门面 (委托已绑定 AppStoresConfigBackend)
    yaml_fallback.py          # 未绑定存储后端时的原子 YAML 回退
    mcp_config.py             # data/config/mcp.yaml 原子读写

  ai/
    agent/                    # Agent 后端适配 (backends/: PiAgentBackend、Mock)
    asr/                      # 流式/离线 ASR 适配器与控制器 (Sherpa-ONNX、Vosk、Whisper 等)
    knowledge/                # 资料库抽取、向量索引与检索
    llm/                      # 对话引擎、chat_loop、request_runner、tool_session、compact_manager、
                              # dialog_repair、speculative_dialog、usage_metering、formats/、template/
    memory/                   # 混合检索、艾宾浩斯衰减、提取、去重、回放结算与后端
    perception/               # 屏幕感知调度、视觉摘要、本地/云端提示词与文本反射
    t2i/                      # 文生图适配器与工作流
    tools/                    # 薄包装 LLM 工具 (含 agent_tools、memory_tools、story_tools 等)
    tts/                      # TTS 适配器、管理器与本地服务进程管理
    vision/                   # 图像理解适配器、服务与纯输入预处理 (prepared_input.py)

  core/
    adapters/                 # 统一 AdapterRegistry 与 @builtin_adapter 自动发现
    agent/                    # Agent IPC、Pi 运行时管理、AgentStore 与 permissions/ 权限策略内核
    app_update/               # GitHub Release / 源码包自更新
    bootstrap/                # 冻结环境日志与基础进程引导
    chat_history/             # history.db 会话存储、分支、BehaviorStateStore、CharacterStateStore、AgentReportStore
    document/                 # TXT/PDF 文档摄取、弹性切片与内容寻址仓库
    effects/                  # 特效数据结构与触发匹配
    knowledge/                # 资料库目录、导入源与 Lorebook 解析
    media/                    # 通用图像/视频/音频处理、抠图与 avatar/ (l2d/mmd/vrm/pmx/registry)
    messaging/                # 消息模型、流式解析、formats/ 与框架无关 turn 策略
    model_assets/             # 本地模型下载、缓存清单与完整性校验
    packaging/                # .char/.bg/.effect 打包、CCv2/CCv3/.charx 角色卡导入、离线 VN 导出
    perception/               # 感知策略、场景 YAML、节流门控与缓冲缓存
    runtime_env/              # Python、pip、依赖约束、PyTorch 路由与运行环境诊断
    security/                 # 归档与下载来源安全校验
    sprite/                   # 立绘匹配、过渡校准 (transition_presentation) 与 mouth/ 口型同步
    storage/                  # StorageLayout、StorageHub、FileDocumentStore、SqliteEngine、migrations/、stores/
    story/                    # 纯确定性、零 I/O 剧本 Schema、规则、编译与路径模拟
    usage/                    # 价格表、汇率、用户价目与余额查询能力
    vector_store/             # SQLite + FTS5 + 向量混合存储引擎

  plugin_system/              # 宿主插件平台 (host/、registry/、install/、update/、requirements/、publisher/)
  plugins/                    # 用户安装与本地开发插件目录 (不存放宿主源码)
  sdk/                        # 跨层与插件公共契约 (adapters/、agent/、chat_ui_theme/、cli/、
                              # exception/、host/、logging/、register/ 及顶层稳定协议模块)
  i18n/                       # 后端进程直出三语包 (locales/{zh_CN,en,ja}.json)
  tools/                      # 本地离线媒体处理与过渡工具 (file_util 薄兼容层、migrate_helper 等)
  scripts/                    # 平台启动/安装、便携包、Android 交叉编译与 presubmit 钩子
  assets/                     # 内置工作流 YAML、聊天皮肤、新手角色/背景包、Agent 策略与技能
  docs/                       # 分类文档 (ai/、agent/、android/、architecture/、avatar/、chat/、guides/、plugins/、releases/、story/)
  data/                       # 运行时持久化数据 (统一由 core/storage/layout.py 管理)
  test/                       # 对齐源码分层的单元/架构/集成/E2E 测试
```

---

## 4. 各层核心职责补充说明

### 4.1 `application/` 命名与装配约定

- 面向 Bridge 的公开用例优先使用 `verb_noun.py` 动作模块（如 `chat/start_chat.py`、`chat/stop_chat.py`、`chat/build_effect_context.py`、`model_assets/download_model.py`、`plugins/install_plugin.py`、`characters/generate_character.py`）；仅领域唯一稳定入口允许命名为 `management.py`。
- **禁止**在 `application/` 中出现 `service.py`、`manager.py`、`helpers.py`、`utils.py`（架构测试强制拦截）。
- 应用装配根位于 `application/runtime/`（`stores.py` 装配 `AppStores`、`services.py` 装配 `ApplicationServices`、`bridge_lifecycle.py` 管理有序启停、`provider_bindings.py` 装配内置与插件适配器）；`main.py` 仅保留 `<= 150` 行纯启动装配。
- 剧情模式（`application/story/prompt_runtime.py` 的 `StoryPromptHooks`）与会话行为扩展（`application/session_behavior/capability.py` 的 `SessionBehaviorCapability`）为两条正交运行轨道：前者服务简化节点剧本，后者服务 Novel Theater 与插件自定义玩法模式。

### 4.2 `ai/` 与 `core/story/` 边界澄清

- 仓库中**不存在** `ai/story/` 目录：剧本提示词模板位于 `ai/llm/template/story/`，剧本工具位于 `ai/tools/story_tools.py`，剧本生成、编辑与运行时评估位于 `application/story/`，纯确定性模型与校验位于 `core/story/`。
- `ai/tools/` 仅做薄包装（参数校验、上下文读取与调用注入端口），不直接实现复杂文件/打包逻辑，也不反向导入 `application/`（需要调用宿主能力时经 `sdk/host/llm_runtime.py` 或能力注入端口）。

### 4.3 `plugin_system/` 与 `sdk/` 分工

- 仓库中**不存在** `plugin_system/contributions/` 目录：插件能力与 UI 贡献的注册接口位于 `sdk/register/` 与 `sdk/ui_extensions.py`，收集与生命周期管理位于 `sdk/manager.py` 与 `plugin_system/host/service.py`，Bridge 侧面向前端的目录投影与鉴权位于 `application/plugins/catalog.py` 与 `frontend_bridge_core/plugin_auth.py`。

### 4.4 `tools/` 定位

- `tools/migrate_helper/` 仅作为源码用户无法启动 React 前端时的过渡引导弹窗，不得继续新增设置或聊天功能。
- `tools/file_util.py` 已收敛为薄兼容门面，角色/背景/特效打包逻辑统一归属 `core/packaging/`。

---

## 5. 源码、生成产物与运行时数据

| 路径 | 类型 | 规则与生成命令 |
| --- | --- | --- |
| `frontend/src/shared/config/generatedProviderSpecs.json` | Provider 规格同步产物 | 由 `python -m config.specs.sync` 从 `config/specs/` 生成，禁止手改 |
| `frontend/src/shared/config/generatedConfigTypes.ts` | 配置 TS 类型同步产物 | 由 `python -m config.models.sync` 从 `config/models/` 生成，禁止手改 |
| `frontend/src/shared/config/generatedConfigDefaults.json` | 配置默认值与边界同步产物 | 由 `python -m config.models.sync` 从 `config/models/` 生成，禁止手改 |
| `frontend/src/shared/platform/standalone/ai/generatedTemplateLocales.json` | Standalone 提示词同步产物 | 由 `python -m ai.llm.template.sync_standalone` 从 `ai/llm/template/catalog/` 生成，禁止手改 |
| `frontend/src-tauri/resources/*` | Tauri 构建暂存物 | 由 `pnpm prepare:tauri-resources` 生成，禁止手改 |
| `frontend/dist/`、`frontend/dist-toy/`、`build/`、`build_exe/` | 构建产物 | 不作为源码评审对象 |
| `data/` | 本地持久化与缓存数据 | 路径解析统一走 `core/storage/layout.py:StorageLayout` |
| `plugins/` | 用户/本地插件目录 | 禁止迁入宿主平台源码 |
| `cache/`、`logs/`、`output/`、`.tmp/` | 运行时或工作树临时目录 | 不得被源码模块依赖 |

---

## 6. 测试与架构守卫矩阵

| 守卫测试 | 保护范围 |
| --- | --- |
| `test/unit/architecture/test_import_boundaries.py` | 7 层 DAG 依赖矩阵、零 `ALLOWED_VIOLATIONS`、`core/story/` 零 I/O、`application/` 命名规范、`main.py <= 150` 行、退役路径禁令 |
| `test/unit/architecture/test_config_layout_boundaries.py` | `config/` 子包布局、19 个历史文件清零、`config/**/*.py <= 500` 行 |
| `test/unit/architecture/test_bridge_resource_boundaries.py` | Bridge 角色/背景路由必须经 Use Case 执行，禁止直接文件/压缩操作 |
| `test/unit/architecture/test_chat_runtime_boundaries.py` | `application/chat/host/` 与核心运行时通过 `capabilities` 解耦 |
| `test/unit/architecture/test_llm_boundaries.py` | LLM 核心策略不耦合具体 Provider Adapter / `ConfigManager`，`sdk/adapters/llm_response.py` 零供应商 SDK 依赖 |
| `test/unit/architecture/test_i18n_boundaries.py` | Bridge 零非文档 CJK 硬编码、禁止中文前缀分支 |
| `test/unit/architecture/test_mobile_boundary.py` | 32 个移动端核心文件的直接与传递导入闭包零触达桌面原生依赖 |
| `test/unit/architecture/test_system_config_contract.py` | Python Pydantic 配置模型与前端 `generatedConfigTypes.ts` 1:1 字段对齐 |
| `test/unit/architecture/test_perception_config_contract.py` | 感知默认值与边界跨 Python/TypeScript 对齐 |
| `test/unit/architecture/test_remote_error_i18n_contract.py` | Python/Rust 远程错误码与前端三语词条 1:1 对齐 |
| `frontend/src/test/architecture/characterVisualBoundaries.test.ts` | `modules/character-visual/` 独立边界与适配器隔离 |
| `frontend/src/test/architecture/i18nHardcodeBoundary.test.ts` | 前端源码零未迁移硬编码 CJK |

---

## 7. 新代码放置速查

| 新能力 | 放置位置 |
| --- | --- |
| HTTP/WebSocket 路由与 DTO | `frontend_bridge_core/routes/`、`frontend_bridge_core/transport/` |
| 跨领域用例、状态编排与生命周期 | `application/<domain>/<verb_noun>.py` |
| 剧情会话、生成、编辑与 Prompt 钩子 | `application/story/` + `ai/llm/template/story/` |
| 确定性剧情模型、规则与路径模拟 | `core/story/`（严格零 I/O） |
| 文档切片摄取与自定义会话行为模式 | `core/document/`、`application/session_behavior/`、`sdk/session_behavior.py` |
| LLM/TTS/ASR/T2I/Vision/Memory/Knowledge/Perception/Agent 适配器与引擎 | `ai/<domain>/` |
| LLM tool 薄包装 | `ai/tools/` |
| 持久化引擎、仓储、迁移与资产打包 | `core/storage/`、`core/packaging/` |
| 适配器注册表与自动发现 | `core/adapters/` |
| 模型下载缓存与 Python 运行环境管理 | `core/model_assets/`、`core/runtime_env/` |
| 跨层路径安全校验、原子落盘、SSRF 与进程守护 | `sdk/host/` |
| 宿主插件平台（加载/安装/更新/依赖/发布） | `plugin_system/` |
| 纯内存配置模型与默认值同步 | `config/models/` + `python -m config.models.sync` |
| 内置 AI Provider 规格（LLM/TTS/ASR/T2I/Vision） | `config/specs/<domain>.py` + `python -m config.specs.sync` |
| 跨层与插件稳定契约 | `sdk/` |
| React 页面、领域仓储、多形态渲染、Tauri 壳 | `frontend/src/{app,features,entities,modules,shared}/`、`frontend/src-tauri/src/` |

拿不准放置位置时，按顺序判断：

1. 是否拥有一次用户操作、当前会话、后台任务或应用生命周期？是 → `application/`。
2. 是否只完成一个输入输出明确、无应用会话状态、可独立单测的宿主动作？是 → `core/`。
3. 是否绑定具体 AI Provider、插件平台或传输协议？是 → `ai/`、`plugin_system/` 或 `frontend_bridge_core/`，由 `application/` 编排。
