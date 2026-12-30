# 聊天舞台、互动能力与伴聊子系统设计

> **状态**：生效（现行设计基准）
> **对应源码目录**：`frontend/src/features/chat-stage/`（10 个子目录）、`sdk/stage_layers.py`、`application/chat/{capabilities,dialog_media,history,stage_events,delegation,export_vn}/`、`application/character_relation/`、`application/novel_theater/`、`core/chat_history/`
> **单一事实源（SSOT）**：
> - 舞台 12 槽位层级与插件替换规则：`sdk/stage_layers.py` 与 `frontend/src/features/chat-stage/layers/zIndex.ts`
> - 舞台事件折叠注册表：`application/chat/stage_events/dispatch.py` 与 `frontend/src/features/chat-stage/state/eventHandlers/`
> - 两阶段舞台演出导演扩展点：`application/chat/dialog_media/director/registry.py`（`@director_input` / `@director_output`）
> **关联架构守卫测试**：
> - `test/unit/architecture/test_chat_runtime_boundaries.py`
> - `frontend/src/test/architecture/characterVisualBoundaries.test.ts`
> - `frontend/src/test/architecture/i18nHardcodeBoundary.test.ts`
> - `test/unit/application/chat/`、`test/unit/application/character_relation/`、`frontend/src/test/features/chat-stage/`

---

## 1. 核心职责与非目标（Non-goals）

### 核心职责

1. **沉浸式演出舞台（`frontend/src/features/chat-stage/`）**：以 12 槽位图层栈、响应式窗口档位（`roomy`/`standard`/`compact`/`tiny`/`phone`）、无代码皮肤主题、音频混音/口型分析、桌面小桌宠挂件、历史回放/录屏与离线可游玩 VN 导出构成完整前端演出表面。
2. **可插拔会话能力与伴聊演出（`application/chat/capabilities/` & `dialog_media/`）**：通过 `SessionCapability` + `TurnContextProvider` 管线与 `LineDirector` 两阶段导演机制，无耦合地装配服装分组/自动换装、跨回合角色心情、人物关系图谱、委托任务卡片与 Novel Theater 行为模式。
3. **非破坏性时间线与可重放历史（`core/chat_history/` & `application/chat/history/`）**：支持单时间线分支回溯、不重算媒体的帧级回放快照（`ReplayStore`）与按需语音补全。

### 非目标（Non-goals）

- **舞台不直接调用 LLM、TTS 或操作本地 SQLite**：全部状态变化源自 Bridge 推送的聊天流事件（`ChatStreamService`）与受控命令（`sendCommand`）。
- **业务能力不硬编码写进 `session.py` / `llm_worker.py`**：服装、心情、关系、记忆、资料库、感知、行为与委托能力必须通过 `application/chat/capabilities/` 注册（受 `test_chat_runtime_boundaries.py` 强制约束）。
- **插件不能突破舞台关键交互层**：插件仅可挂载至 7 个允许槽位或替换 8 个声明内置层，无法劫持 `dialog`、`controls`、`chrome`、`drawer`、`modal` 主交互栈。

---

## 2. 舞台图层架构与控制器编排（`frontend/src/features/chat-stage/`）

`ChatStagePage.tsx` 嵌套于 `<StageLayerProvider>` 中，将状态与副作用委托给 `useChatStagePageController`（下设 11 个专职子控制器：`Attachments`、`CaptureModals`、`Composer`、`DesktopWindow`、`DialogPlayback`、`HistoryReplay`、`LayerComposition`、`MicStream`、`PluginOverlay`、`RuntimeConfig`、`ScreenShare`），状态规约按 6 组领域事件表（`visuals`、`audioEffects`、`dialogInteraction`、`sessionLifecycle`、`inputPerception`、`capabilitiesPlugins`）与后端 `application/chat/stage_events/` 镜像对齐。

### 2.1 12 槽位图层栈与插件边界（`sdk/stage_layers.py` & `layers/`）

```mermaid
flowchart BT
    S1["100 backdrop — 背景 (插件可挂载/可替换 background)"]
    S2["200 cg — CG 画面 (插件可挂载/可替换 cg)"]
    S3["300 underlay — 后置氛围/特效 (插件可挂载/可替换 ambient-back)"]
    S4["400 scene — 角色立绘/模型 (插件可挂载/可替换 sprites)"]
    S5["500 midground — 前置氛围/遮罩 (插件可挂载/可替换 ambient-front, scrim)"]
    S6["600 dialog — 对话框与选项栈 (宿主独占)"]
    S7["700 controls — 输入栏 / 回放条 / 工具栏 (宿主独占)"]
    S8["800 hud — 状态/统计/用量/反应气泡/任务卡 (插件可挂载 <=79 / 可替换 reaction-bubble, stats)"]
    S9["900 chrome — 顶部工具栏 / CG 控制 / 窗口缩放 (宿主独占)"]
    S10["1000 drawer — 小说目录抽屉 / 剧情调试 (宿主独占)"]
    S11["1100 modal — 历史 / 设置 / 屏幕共享 / 拍照弹窗 (宿主独占)"]
    S12["1200 floating — 独立浮层 / 小桌宠 / 悬浮插件窗 (插件可挂载)"]

    S1 --> S2 --> S3 --> S4 --> S5 --> S6 --> S7 --> S8 --> S9 --> S10 --> S11 --> S12
```

- 30 个内置图层分别定义于 `builtinSceneLayers.tsx`、`builtinOverlayLayers.tsx` 与 `builtinDrawerModalLayers.tsx`。
- `resolveStageLayers()`（`layers/resolver.ts`）统一裁决模式策略（`cg`、`miniAvatar`、`replay`）、插件权限校验、`modalBlocking` / `opaqueFullSurface` 遮挡状态，所有非内置层经 `StageLayerHost` 的 `StageLayerErrorBoundary` 隔离防崩溃，用户可通过 `StageLayerManagerPopover` 动态显隐/浮动/重置插件层。

### 2.2 响应式窗口档位、移动端与小桌宠模式

- **自动缩放与 4+1 档位（`dialogViewportLayout.ts`、`stageTier.ts`）**：参考视觉小说画布 `1280×820`（自动缩放区间 `[0.76, 2.0]`）；桌面端通过带 `24px` 迟滞的 `useStageTier` 划分为 `roomy`（`>=1280×760`）、`standard`（`>=960×560`）、`compact`（`>=720×430`）与 `tiny`；移动端窄视口（`<=760px`）映射至主题档位 `phone`，动态收紧最大立绘槽位数，通过 `MobileStagePage` 将弹出面板转为全屏子页，经 `usePhoneKeyboardInset` 适配 Android 软键盘，并通过 `useAndroidFloatingSync` 驱动 Android 系统悬浮小桌宠。
- **手机舞台（`data-phone-layout="true"`，`styles/phone-stage.css`）**：顶栏 `PhoneStageTopBar` 只有返回、名字与状态、数值；连接断开时状态处显示连接情况。台词单独一个框；输入框、下面一排图标和展开的「更多」是另一个框，画在同一块底上（`--phone-dock-plate-floor`），中间没有线。这排图标不带文字和底色，由 `dialog-toolbar` 图层渲染（`PhoneStageControls`），有输入框时移进输入框下方，没有输入框（小说、错误提示）时停在底部。最右边的「更多」打开 `PhoneStageDrawer`：它从底部展开，抬高 `--stage-dock-floor`，输入框、台词和选项随之上移；每页 8 个按钮，左右滑动翻页，插件按钮排在内置按钮之后，结束聊天在最后。屏幕高度不超过 580px（横屏、分屏）时面板不再抬高，它自己有一块底，占住台词和输入框的位置，这时两者都隐藏。台词框用主题面板（没有就用对话框）的底，设置里选的填充和不透明度只作用于它；输入框、图标和「更多」用面板（没有就用工具栏）的底，始终看得清字。盖住整个舞台的面板用 `useDismissOnBack` 或 `usePhoneStagePanel` 登记返回键。手机上没有自动隐藏输入框，沉浸相关开关不显示。
- **桌面小图标挂件（`MiniAvatarStage.tsx`）**：开启 `miniAvatarMode`（且非回放/远端移动）时切换为紧凑圆形头像 + 气泡 + 环形控制 + 快捷输入栏，支持桌面贴边停靠（`DesktopMiniDockSide`）、悬停显隐与全局快捷键唤起。
- **音频链路（`audio/`）**：`ChatSoundPlayer` 统一协调 BGM、环境音、独立 SFX、语音预取池（`voicePrefetchPool.ts`）与单轨语音通道（`voiceChannel.ts`）；`voiceAnalyser.ts` 实时提取振幅送入 `routeAvatarVoice()` 驱动静态/动态形象口型同步；`stageAudioMixer.ts` 将混音流输出给录屏导出器。

---

## 3. 伴聊能力管线与两阶段舞台导演

```mermaid
flowchart LR
    Input["用户输入 / 定时触发"]
    Pipe["TurnContextPipeline\nadmit_turn -> contribute_user_prompt -> before_chat -> message_added"]
    LLM["主对话 LLM 流式生成"]
    Dir["LineDirector (stage_director.py)\n3 Inputs + 4 Outputs (tone/motion/expression/mood)"]
    Media["CharacterMediaHandler\n立绘解析 + TTS 合成 + CG 生成"]
    Settle["回放结算 (TurnSettlement.spoken_dialog_ids)\n仅提交用户实际听到的台词对应心情与记忆"]

    Input --> Pipe --> LLM --> Dir --> Media --> Settle
```

### 3.1 `TurnContextPipeline` 能力扩展（`application/chat/capabilities/`）

所有聊天域伴聊功能均通过 `SessionCapability` 与 `TurnContextProvider` 挂载，核心伴聊能力包括：

| 能力 | 核心实现 | 状态持久化与上下文协议 |
| --- | --- | --- |
| **服装分组与自动换装** | `OutfitRuntimeController`、`OutfitSessionCapability`（`outfit.py`、`outfit_session.py`、`outfit_prompt.py`） | 对拥有多套立绘分组的角色在 `SqliteSessionStore` 持久化 `OutfitState(character_name, active_group, locked, updated_at_ms)` 与 `auto_outfit_switch`；`before_chat` 注入 `[Shinsekai:outfit]`（含当前服装、可选分组、上回合切换失败反馈与按组过滤的立绘索引）；支持实时命令 `set-character-outfit` 与 `set-auto-outfit-switch`。 |
| **跨回合角色心情 / 状态** | `CharacterStateSessionCapability`、`CharacterStateKeeper`、`MoodCommits`（`character_mood*.py`、`character_state.py`） | 按稳定主键 `Character.id`（非名称）写入会话 `history.db` 的 `CharacterStateStore`（绑定分支与回合，回档自动回退）。`admit_turn` 时单次读取按半衰期衰减（`HALF_LIFE_MS`）的快照，确保主回复（`[Shinsekai:state]`）与舞台导演视图一致；仅将用户实际听完的台词（`TurnSettlement.spoken_dialog_ids`）对应的导演心情提案按序提交；绑定 `SessionBehavior` 时自动停用。 |
| **人物关系图谱** | `CharacterRelationUseCase`（`application/character_relation/manage_relations.py`）+ `capabilities/relation.py` | 支持单次 1..1000 条原子图谱操作（`add_node`/`delete_node` 禁止删宿主节点并级联清边/`upsert_edge`/`delete_edge`），经 `CharacterUseCase._mutation_lock` 串行化写入 `CharacterCatalogPort`；对话期以 `[Shinsekai:relation]` 注入好感度与关系描述。 |
| **委托 Agent 任务卡片** | `AgentDelegationSessionCapability`（`capabilities/agent_delegation.py`、`delegation/`）+ `frontend/src/features/chat-stage/task-cards/` | 向角色开放窄委托工具，经 `[Shinsekai:tasks]` 注入状态；前端 `useChatTaskCards` 仅展示当前 `(conversationId, branchId)` 下 `roleplay` 来源任务，按 `rootTaskId` 折叠升级交接链，保留活跃 + 最多 3 张 12 小时内已完结卡片，支持点击重放任务汇报（`agent-report-replay`）。 |
| **Novel Theater 与插件行为** | `SessionBehaviorCapability`（`application/session_behavior/`）+ `NovelTheaterBehavior`（`application/novel_theater/`） | 详见 [`../architecture/DOCUMENT_STAGE_AND_BEHAVIOR_SDK_PLAN_zh-CN.md`](../architecture/DOCUMENT_STAGE_AND_BEHAVIOR_SDK_PLAN_zh-CN.md)。 |

### 3.2 两阶段舞台导演（`application/chat/dialog_media/`）

- **触发与熔断（`stage_director.py`）**：默认启用（`ApiConfig.stage_director_enabled`），或由支持 `two_step_emotion_cues` 的 TTS 适配器在兼容模式触发；内置 7 种固定 ASCII 跳过原因（`novel_script`、`preset_voice`、`text_only`、`player_line`、`compat_mode`、`circuit_open`、`nothing_to_decide`）与会话级 `DirectorCircuitBreaker`（连续 3 次超时熔断 60s），避免拖慢演出。
- **插件式输入/输出注册（`director/registry.py`）**：自动发现 `@director_input` 与 `@director_output` 子类按 `(order, id)` 装配：
  - **3 项输入**：`RecentDialogueInput`（10）、`CharacterStateInput`（20）、`PreviousPerformanceInput`（30）；
  - **4 项输出**：`ToneOutput`（10，按 `TONE_SEGMENTS -> INLINE_TAGS -> VOICE_INSTRUCTION -> NONE` 优先级决定语音情绪指令）、`MotionOutput`（50）、`ExpressionOutput`（52）、`MoodOutput`（60，搭便车产出不单独触发请求）。
- **单句导演执行（`direct_line.py`）**：`LineDirector.direct()` 在 `CharacterMediaHandler` 合成 TTS 与定稿立绘前调用，经 `showable_sprite()` 校验目标立绘且绝不覆盖固定录音立绘。另由 `cg_prompt_director.py` 负责 CG 提示词改写与背景配图触发。画图工具 `draw_picture` 的说明与 `CgMediaHandler` 依据同一判定（`session_director_enabled()`，会话开始时确定）：导演开启时角色用自然语言描述画面，由导演改写后在后台出图；关闭时角色直接写英文出图提示词，图片完成后才继续播放后面的台词。

---

## 4. 历史分支、帧级回放与导出（`history/`、`replay/`、`export_vn/`）

1. **分支与回溯（`core/chat_history/` & `application/chat/history/`）**：
   - `SqliteSessionStore` 维护追加式回合树与非破坏性压缩检查点（`CompactCheckpoint`），配合 `BehaviorStateStore`、`CharacterStateStore`、`AgentReportStore`；回溯（`revert_chat_history` / `pop_last_assistant_turn`）原子联动截断分支状态、行为快照与记忆关联。
2. **帧级回放快照（`history/replay_store.py` & `replay.py`）**：
   - `ReplayRecorder` 监听 `REPLAY_OBSERVED_EVENTS` 经 `STAGE_EVENT_REGISTRY` 折叠舞台状态，在 `dialog.end` 时以 64 位 SHA-256 `dialogId` 原子落盘 `<key>.frame.json`（含剥离令牌的 `portable_urls()`）、`<key>.voice.json` 与 `<key>.wav`。
   - `ChatReplayService`（`prepare -> start -> control -> cancel`）直接重放录制帧，不重新运行立绘匹配或 LLM，必要时按需补全缺失语音（`replay_voice.py`）。
3. **多形态导出（`replay/useReplayCapture.ts`、`export_vn/export_playable_vn.py`）**：
   - 前端支持复制文本、导出长图 PNG、保存 CG、录制混音 WebM/MP4 视频；
   - **离线可游玩 VN 导出**（`VnExportDialog` -> `PlayableVnExportRequest` -> `core/packaging/vn_export_package.py`）将选定对话区段、立绘缩放/取景/偏移布局、皮肤 CSS 变量与可选 MP3 转码语音打包为免后端静态 HTML/CSS/JS 目录或 `.zip`。

---

## 5. 必须复用的既有抽象 & 常见反模式（Do / Don't）

### 必须复用（Do）

- **扩展会话伴聊逻辑**：实现 `application/chat/capabilities/contracts.py` 的 `SessionCapability` / `TurnContextProvider`，不要侵入 `session.py` / `startup.py` / `llm_worker.py`。
- **扩展两阶段演出决策**：在 `application/chat/dialog_media/director/{inputs,outputs}/` 新增 `@director_input` / `@director_output` 插件，由 `registry.py` 自动发现。
- **新增舞台图层或插件浮层**：遵循 `sdk/stage_layers.py` 12 槽位规范与 `resolveStageLayers()`，并通过 `StageLayerErrorBoundary` 隔离。
- **跨回合状态与历史回档一致性**：状态表锚定 `(branch_id, turn_seq)` 并以 `Character.id`（非可变名称）作为主键，且仅基于最终 `TurnSettlement.spoken_dialog_ids` 提交副作用。
- **监听舞台事件**：在后端 `application/chat/stage_events/` 与前端 `chat-stage/state/eventHandlers/` 对称登记，自动获得快照折叠与回放录制能力。

### 常见反模式（Don't）

- **不要**在 `CharacterState` 或关系图谱中以可重命名的 `character.name` 作为持久化主键。
- **不要**在 LLM 刚生成完文本（尚未播完）时就提交角色心情变化或触发不可撤销的演出副作用（用户打断/跳过后会造成“未听过的台词污染状态”）。
- **不要**在回放期间重跑立绘语义检索或覆盖实时 `ReplayStore` 帧文件。
- **不要**绕过 `StageLayerProvider` 用超高硬编码 `z-index: 99999` 悬浮遮挡弹窗或对话框。

---

## 6. 相关文档

- [聊天运行时与 DAG 工作流架构](CHAT_RUNTIME_AND_WORKFLOW_zh-CN.md)
- [LLM 对话引擎、可插拔格式、工具与用量计量](LLM_ENGINE_AND_TOOLS_zh-CN.md)
- [文档驱动舞台底座与会话行为 SDK（SessionBehavior）](../architecture/DOCUMENT_STAGE_AND_BEHAVIOR_SDK_PLAN_zh-CN.md)
- [前端与跨端 Platform Adapter 架构](../architecture/FRONTEND_ARCHITECTURE_zh-CN.md)
- [聊天历史回放与导出 CUJ](../guides/CHAT_REPLAY_CUJ_zh-CN.md)
