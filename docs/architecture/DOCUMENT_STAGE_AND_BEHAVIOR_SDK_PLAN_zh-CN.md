# 文档驱动舞台底座与会话行为 SDK（SessionBehavior）架构规范

> **状态**：生效（核心共享底座、Novel Theater 与公开 `sdk/session_behavior*.py` 插件 SDK 均已落地；原规划中的 Phase 4.1「Galgame 讲堂」内置模式暂未立项实现；保留原文件名以兼容历史外链）
> **对应源码目录**：`sdk/{session_behavior,session_behavior_commands,session_presentation,session_setup,casting,stage_layers}.py`、`sdk/register/runtime.py`、`core/document/`、`core/chat_history/behavior_state_store.py`、`application/documents/`、`application/session_behavior/`、`application/novel_theater/`、`frontend/src/features/novel-theater/`、`frontend/src/features/chat-stage/layers/`
> **单一事实源（SSOT）**：
> - `SessionBehavior` 公共契约与命令协议：`sdk/session_behavior.py`、`sdk/session_behavior_commands.py`、`sdk/session_setup.py`、`sdk/session_presentation.py`、`sdk/casting.py`、`sdk/stage_layers.py`
> - 插件行为注册入口：`sdk/register/runtime.py:register_session_behavior()`
> - 行为状态分支快照表：`core/chat_history/behavior_state_store.py`（`session_state_snapshots`）
> **关联架构守卫测试**：
> - `test/unit/architecture/test_import_boundaries.py`
> - `test/unit/core/document/`、`test/unit/application/session_behavior/`、`test/unit/application/novel_theater/`、`test/unit/sdk/`

---

## 1. 核心职责与非目标（Non-goals）

### 核心职责

1. **宿主共有机制下沉**：将长文档摄取与内容寻址仓库（`core/document/`）、引用计数回收（`application/documents/`）、演员/路人 NPC 映射（`sdk/casting.py`）、随聊天回档同步回退的分支安全状态槽（`BehaviorStateStore`）、舞台真实完播回调（`on_playback_idle`）、无副作用独立预取器（`SpeculativePrefetchCoordinator`）以及压缩指令扩展钩子（`BeforeCompactContext`）收口为宿主共有内核。
2. **可插拔会话行为协议（`SessionBehavior`）**：将“交互模式、推进节奏、状态转移、前端配置页布局与压缩保留规则”抽象为公开 SDK 契约，由同一套底座同时支撑内置 **小说剧场（Novel Theater）** 与第三方插件自定义玩法模式（经 `--behavior-id` / `--behavior-config` 启动）。

### 非目标（Non-goals）

- **不取代简化节点剧情模式（Story Mode）**：**Story Mode 与 `SessionBehavior` 是两条完全正交的运行轨道**。简化剧情模式通过 `application/story/prompt_runtime.py:StoryPromptHooks`（`BEFORE_CHAT` + `MESSAGE_ADDED` + `story-prompt-binding.json` / `story-session.json`）运行，不依赖 `SessionBehavior` 或 `BehaviorStateStore`。
- **不向行为插件暴露底层 LLM 凭据或宿主机绝对路径**：插件通过 `SessionRuntimePort` 调用宿主 LLM 与读取只读的 `SessionPresentationProfile`（背景/特效/角色摘要视图）。
- **不为无立绘路人 NPC 生成通用“黑衣人”占位立绘**：未绑定本地角色的纯路人走纯对话框通道（不占 3 人立绘槽、不触发 TTS）；已绑定本地角色但剧情尚未揭晓身份者通过 `CastBinding.silhouette_until_revealed` 在前端渲染层叠加真实轮廓暗影剪影。

---

## 2. 总体架构与双轨对比

```mermaid
flowchart TD
    Workspace["ChatWorkspacePage\n支持 normal / story / novel / behavior:{pluginId}"]

    subgraph TRACK_STORY["轨道 A：简化剧情模式 (Story Mode)"]
        StoryHooks["application/story/prompt_runtime.py\nStoryPromptHooks (BEFORE_CHAT + MESSAGE_ADDED)"]
        StoryFiles["story-prompt-binding.json & story-session.json"]
        StoryHooks --> StoryFiles
    end

    subgraph TRACK_BEHAVIOR["轨道 B：SessionBehavior 能力管线 (Novel Theater & 插件玩法)"]
        Cap["application/session_behavior/capability.py\nSessionBehaviorCapability (BaseSessionCapability)"]
        Port["HostSessionRuntimePort\nLLM / DialogStream / 异步提交 / 插件舞台页"]
        Prefetch["SpeculativePrefetchCoordinator\n独立单并发预取 (不写历史/不误杀前台)"]
        BehImpl["具体实现\nNovelTheaterBehavior 或 插件 SessionBehavior"]
        StateStore["core/chat_history/behavior_state_store.py\nhistory.db: session_state_snapshots (OCC)"]
        DocRepo["core/document/repository.py\ndata/documents/{doc_id}/ (内容寻址 + 引用计数 GC)"]

        Cap --> Port
        Cap --> Prefetch
        Cap --> BehImpl
        Cap --> StateStore
        BehImpl -. "可选文档绑定" .-> DocRepo
    end

    Workspace -- "mode=story" --> StoryHooks
    Workspace -- "mode=novel 或 behavior:{id}" --> Cap
```

---

## 3. 文档摄取与内容寻址存储（`core/document/` & `application/documents/`）

### 3.1 文档模型与摄取流水线

| 模块 | 关键类型 / 函数 | 现行契约 |
| --- | --- | --- |
| `core/document/models.py` | `ChapterEntry`、`DocumentChunk`、`DocumentManifest`、`IngestedDocument`、`SessionDocumentBinding` | 全部为冻结 dataclass。`ChapterEntry` 含 `index, title, char_start, char_end, page_start, page_end`；`DocumentChunk` 使用 `chunk_id` 与 `chapter_index` 及有界 `lookahead`；`DocumentManifest` 记录 `source_format`、`total_chunks`、`total_chapters`、`created_at_ms`、`page_count`、`chunk_config`；`SessionDocumentBinding` 记录 `doc_id`、`behavior_id`、`bound_at_ms`、`source_filename`。 |
| `core/document/ingest.py` | `compute_doc_id()`、`decode_text_bytes()`、`heal_pdf_line_breaks()`、`detect_chapters()`、`ingest_txt()`、`ingest_pdf()`、`ingest_document()` | `doc_id` 为原文件字节 SHA-256 64 位十六进制摘要；文本支持 UTF-16 BOM / UTF-8 BOM / UTF-8 / GB18030 自动探测；PDF 解析依赖 `pypdf>=5.0.0`（已合入 `requirements-runtime-core.txt`），支持硬回车修复与书签/正则分章（无章节标题时按 5000 字生成虚拟章节）。 |
| `core/document/chunker.py` | `chunk_document()` | 兼顾章节边界、段落边界与中英文成对引号（`“”`/`「」`/`『』`/`""`）的弹性切片，避免在半句对白中截断。 |
| `core/document/repository.py` | `DocumentRepository(StorageLayout)` | 在 `StorageLayout.documents_dir` 下按 `doc_id` 管理 5 个白名单产物：`manifest.json`、`normalized.txt`、`chapters.json`、`chunks.jsonl`、`index.sqlite`；采用 `.ingest-*.tmp` / `.trash-*.tmp` 临时暂存、`fsync` + `durable_rename` 原子提交与启动期残留清理。会话侧通过 `document-binding.json` 声明绑定。 |
| `application/documents/reclaim_documents.py` | `read_bound_doc_id()`、`scan_referenced_doc_ids()`、`reclaim_unreferenced_documents()` | 扫描会话历史目录及附加目录中的 `document-binding.json`，引用计数归零后安全回收未被引用的共享文档。 |

---

## 4. 公开 `SessionBehavior` SDK 契约（`sdk/`）

原 `application/session_behavior/protocol.py` 已收敛为薄重导出层，真实权威契约位于 `sdk/`：

### 4.1 协议与值对象总览

| 模块 | 核心符号 | 契约要点 |
| --- | --- | --- |
| `sdk/session_behavior.py` | `SessionBehavior`、`BaseSessionBehavior`、`SessionRuntimePort`、`SessionBehaviorContribution`、`InteractionPolicy`、`BehaviorOption`、`BehaviorStateEnvelope`、`BehaviorTransition`、`CommandResolution`、`UserInputInterceptResult`、`SessionBehaviorInitContext` | - **`InteractionPolicy`**：`hide_input_layer`、`playback_end_action`（`"idle" \| "auto_advance" \| "show_options"`）、`allow_free_text_interject`、`allow_unbound_speakers`、`window_topbar`（`"auto" \| "show" \| "hide"`）。<br>- **`BehaviorOption`**：`id, label, action, payload`。<br>- **`BehaviorStateEnvelope`**：`behavior_id, state_version, stage_policy, hud, options, casting`（由 `behavior.state.replace` 推送给前端）。<br>- **`CommandResolution`**：`status`（`"accepted" \| "duplicate" \| "stale_version" \| "rejected"`）、`envelope`、`error_code`、`error_message`。<br>- **`SessionBehavior` 核心方法**：`describe_state()`、`handle_command()`、`on_playback_idle()`、`on_before_compact()`、`get_casting_map()`、`on_state_restored()`；`BaseSessionBehavior` 另提供 `build_initial_state`、`on_runtime_bound`、`on_session_ready`、`on_user_input`、`on_shutdown`。 |
| `sdk/session_behavior_commands.py` | `BehaviorCommand`、`parse_behavior_command()`、`CommandIdempotencyCache` | `BehaviorCommand(command_id, action, expected_state_version, payload)` 配合按 `(branch_id, command_id)` 索引的线程安全 LRU 幂等缓存，避免网络抖动重放导致状态重复推进或乐观锁误判。 |
| `sdk/session_presentation.py` | `BackgroundMediaView`、`EffectItemView`、`EffectGroupView`、`SessionPresentationProfile`、`DialogStreamSession` | 向行为实现提供只读、无宿主机物理路径的舞台资源视图及上下文管理的流式对白输出会话。 |
| `sdk/session_setup.py` | `SETUP_BLOCK_IDS`（8 块）、`SETUP_MODES`（`composed \| custom_page`）、`SETUP_SLOTS`（`main \| sidebar`）、`SessionSetupSpec`、`SessionLaunchContext`、`CharacterSelectionConstraints` | 声明式定义行为模式在 `ChatWorkspacePage` 中的启动配置界面（支持复用宿主标准配置块或嵌入插件自定义配置页 `PluginSessionSetupHost`）。 |
| `sdk/casting.py` | `CastBinding`、`CastingMap` | `CastBinding(character_name, display_name, aliases, role, silhouette_until_revealed, revealed)`，负责在 OpenCC 简繁转换前按原名/别名匹配本地角色、派生逐说话人媒体校验谓词及控制未揭晓角色的暗影剪影态。 |
| `sdk/stage_layers.py` | `STAGE_LAYER_SLOTS`（12 槽位）、`PLUGIN_ALLOWED_STAGE_SLOTS`（7 槽位）、`PLUGIN_REPLACEABLE_LAYERS`（8 内置层） | 行为与插件舞台图层安全叠加契约，与前端 `chat-stage/layers/zIndex.ts` 1:1 同步。 |

### 4.2 `SessionRuntimePort` 宿主能力面

`application/session_behavior/runtime_port.py:HostSessionRuntimePort` 为行为实现提供受控宿主能力：
- `complete_llm` / `stream_llm`（复用宿主 LLM 凭据，不泄露 API Key）；
- `deliver_dialogs` / `open_dialog_stream`（向舞台发送结构化对白演出）；
- `commit_async_transition`（异步场景下的 OCC 版本校验状态提交）；
- `present_plugin_page` / `dismiss_plugin_page` / `emit_custom_event`（驱动舞台插件图层与自定义事件）；
- `get_presentation_profile` / `set_busy`。

---

## 5. 运行时集成与内置 Novel Theater 落地

### 5.1 `SessionBehaviorCapability` 与分支安全状态存储

- **能力装配（`application/session_behavior/capability.py`、`plugin_attachment.py`）**：`SessionBehaviorCapability` 作为标准 `BaseSessionCapability`（`capability_id = "session_behavior"`）接入聊天能力管线，协调自由文本准入控制（`BehaviorTurnContextProvider`）、命令幂等与乐观并发执行、`on_playback_idle` 完播回调、`BeforeCompactContext` 自定义压缩指令收集，以及 `SpeculativePrefetchCoordinator` 单并发预取（状态转移或切换分支时自动失效作废）。
- **分支原子状态快照（`core/chat_history/behavior_state_store.py`）**：在会话 `history.db` 中维护独立表 `session_state_snapshots(branch_id, turn_seq, behavior_id, state_version, state_json, created_at_ms)`（复合主键 `(branch_id, turn_seq, state_version)`），配合 `behavior-turn-journal.json` 崩溃恢复日志；当用户执行历史回溯（`revert`）或切换分支时，行为状态自动回退至目标分支与回合点并回调 `on_state_restored()`。
- **合成内部输入隔离**：`chunk_feed` 等行为内部触发消息通过统一合成来源谓词隔离，不污染长期记忆提取、用户消息展示与回放列表；当活跃会话绑定了 `SessionBehavior` 时，`CharacterStateSessionCapability`（角色心情状态）自动停用且委托 Agent 报告暂缓打断演出。

### 5.2 内置实现：Novel Theater（`application/novel_theater/`）

- `NovelTheaterBehavior`（`NOVEL_THEATER_BEHAVIOR_ID`）声明 `InteractionPolicy(hide_input_layer=True, playback_end_action="auto_advance"|"idle", allow_free_text_interject=False, allow_unbound_speakers=True)`，在 `hud` 中发布最多 500 条章节目录与切片进度，支持点击连播、自动推进与章节跳转。
- `NovelTheaterTurnRunner` 单并发调度节拍生成，结合 `SpeculativePrefetchCoordinator` 预取下一文本切片的台词演出，平滑消除段间等待；配套用例涵盖 `import_document.py`、`extract_cast.py`、`save_casting.py`、`prepare_launch.py`、`bootstrap.py`、`delete_document.py` 及 8 个 `/api/novel/*` Bridge 路由（`frontend_bridge_core/routes/novel_routes.py`）。

---

## 6. 必须复用的既有抽象 & 常见反模式（Do / Don't）

### 必须复用（Do）

- **开发新玩法模式（内置或插件）**：继承 `sdk/session_behavior.py:BaseSessionBehavior`，经 `sdk/register/runtime.py:register_session_behavior()` 注册，并利用 `SessionSetupSpec` 声明工作区配置页。
- **长文档摄取与生命周期管理**：复用 `core/document/{ingest,chunker,repository}.py` 与 `application/documents/reclaim_documents.py`，不另建 PDF/TXT 解析或独立文档目录。
- **行为状态持久化**：通过 `BehaviorTransition.next_state` 与 `BehaviorStateStore` 随 `history.db` 提交，天然获得分支与回档一致性。
- **舞台提前预取**：使用 `SpeculativePrefetchCoordinator` + `ai/llm/speculative_dialog.py:run_speculative_dialog_generation()`。

### 常见反模式（Don't）

- **不要**误以为简化剧情模式（Story Mode）运行在 `SessionBehavior` 上；修改剧情模式运行时请查阅 `application/story/prompt_runtime.py` 与 [`../story/SIMPLE_STORY_NODES_zh-CN.md`](../story/SIMPLE_STORY_NODES_zh-CN.md)。
- **不要**在插件行为中直接读写 `data/plugins/` 存会话进度（会导致用户回档/切分支后状态与对话历史错位）。
- **不要**在后台预取路径中复用主对话 `LLMManager.chat()`（会污染会话历史并误杀前台生成流）。
- **不要**绕过 `BehaviorCommand`（`command_id` + `expected_state_version`）直接从前端发送无版本校验的推进指令。

---

## 7. 相关文档

- [聊天舞台、互动能力与伴聊子系统](../chat/CHAT_STAGE_AND_COMPANION_DESIGN_zh-CN.md)
- [聊天运行时与 DAG 工作流架构](../chat/CHAT_RUNTIME_AND_WORKFLOW_zh-CN.md)
- [简化剧情节点协议](../story/SIMPLE_STORY_NODES_zh-CN.md) · [剧本创作工作区](../story/STORY_MODE_WORKSPACE_zh-CN.md)
- [宿主插件平台架构](../plugins/PLUGIN_SYSTEM_ARCHITECTURE_zh-CN.md) · [Plugin Developer Guide](../plugins/PLUGIN_DEVELOPER_GUIDE.md)
