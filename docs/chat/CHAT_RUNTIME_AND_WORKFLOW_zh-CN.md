# 聊天运行时与 DAG 工作流架构

> **状态**：生效（现行聊天运行时基准）
> **对应源码目录**：`sdk/{graph,messages}.py`、`assets/system/workflow/{default,headless}.yaml`、`application/runtime/`（`workflow.py`、`workers/`、`playback_settlement.py`、`turn_cancel.py`、`turn_output.py`、`line_order.py`、`audio_playback_controller.py`、`event_sink.py`、`context.py`、`shutdown.py`、`latency/`、`services.py`、`stores.py`）、`application/chat/runtime/`、`core/messaging/`
> **单一事实源（SSOT）**：
> - DAG 拓扑与队列连接：`sdk/graph.py`、`assets/system/workflow/default.yaml`
> - 回合生命周期、优先级调度与 3 级准入：`core/messaging/{chat_turn_service,turn_agenda,turn_lifecycle,turn_schedule,turn_identity}.py`
> - 播放已听结算账本：`core/messaging/playback_ledger.py`、`application/runtime/playback_settlement.py`
> - 流式舞台事件协议：`application/runtime/event_sink.py`（`EVENT_PROTOCOL_VERSION = 1`）
> **关联架构守卫测试**：
> - `test/unit/architecture/test_chat_runtime_boundaries.py`
> - `test/unit/architecture/test_import_boundaries.py`
> - `test/unit/architecture/test_mobile_boundary.py`
> - `test/unit/application/runtime/`、`test/unit/core/messaging/`

---

## 1. 核心职责与非目标（Non-goals）

### 核心职责

1. **三阶段队列驱动 DAG 流水线（`sdk/graph.py` + `application/runtime/workflow.py`）**：将一轮对话解耦为 `LLMWorker`（生成与流式解析）→ `DialogMediaWorker`（两阶段舞台导演与 TTS 合成）→ `PresentationWorker`（按序舞台演出与语音播放）三个独立工作线程，通过 `ClearableQueue` 连接，最大化首字/首音响应速度。
2. **并发控制与主动发言调度（`core/messaging/chat_turn_service.py`）**：保证任意时刻最多存在 1 个活跃回合与恰好 1 个终态 `TurnOutcome`，通过 `TurnPriority`、3 级准入检查点与可撤销 `InputTicket` 协调用户输入打断、定时感知/主动发言与委托汇报。
3. **保序、取消与播放已听结算（`line_order.py`、`turn_cancel.py`、`playback_settlement.py`）**：确保并发预处理后的多条台词严格按原始顺序上屏，通过 `PlaybackLedger` 精确追踪用户实际听到的台词（`SAID_STATES`），使上下文历史、长期记忆提取与角色心情仅基于“已听内容”结算。

### 非目标（Non-goals）

- **`sdk/graph.py` 不承载流式取消或业务状态**：DAG 原语仅负责拓扑校验（无环、端口严格 1-to-1 绑定）与队列装配；取消语义由 `TurnHandle.cancelled` 与 `CancelToken` 承担。
- **`main.py` 与 `application/chat/runtime/` 不承载具体传输协议或域业务**：`main.py` 严控 `<= 150` 行；`cmdId`/`cmd.ack` 封包留在 `frontend_bridge_core/transport/chat_commands.py`；记忆、资料库、感知、服装、心情等域逻辑必须经 `application/chat/capabilities/` 挂载，不得直接硬编码入 `session.py` 或 `llm_worker.py`。
- **后端不提供本地音频播放器回退**：已移除旧版 `pygame` 本地播放路径（#663/#664），语音播放一律经 `FrontendVoicePlaybackBackend` 交由 React 舞台播放（无舞台时退回 `UnavailableVoicePlaybackBackend`）。

---

## 2. 端到端 DAG 拓扑与六层标识体系

### 2.1 三阶段流水线与两阶段媒体并发

```mermaid
flowchart LR
    Ingress["Ingress\n用户输入 / ASR / 感知 / Agent 汇报 / 插件提示"]
    TurnSvc["ChatTurnService\nTurnAgenda (优先级队列 + 3级准入)\nUserBatch / TurnLifecycle"]

    subgraph DAG["RuntimeWorkflow (assets/system/workflow/default.yaml)"]
        W1["LLMWorker\n流式生成 + DialogStreamParser\n分配 turn_id & dialog_id"]
        Q1["dialog_queue\n(ClearableQueue)"]
        subgraph W2["DialogMediaWorker (pipelined=True)"]
            S1["Stage 1: Prepare\n有界 1-item 前瞻 / 换装排空\nLineDirector 导演 + LineOrder.open"]
            S2["Stage 2: Voice/Dispatch\nTTS 合成 / 切段 + TurnOutputQueue\nBackgroundCgJobs (outlives_turn)"]
            S1 -- "Queue(maxsize=1)" --> S2
        end
        Q2["presentation_queue\n(经 LineOrder 保序释放)"]
        W3["PresentationWorker\n3rd 准入 + ReplayRecorder\nVoicePlaybackController -> React 舞台"]
    end

    Settle["PlaybackSettlement + PlaybackLedger\n写回已听历史 / 触发记忆学习 / 缓存未听提示"]

    Ingress --> TurnSvc --> W1 --> Q1 --> S1
    S2 --> Q2 --> W3
    W1 -. "open_turn / generation_done" .-> Settle
    W3 -. "presenting / presented / skip" .-> Settle
    TurnSvc -. "on_begin / on_end" .-> Settle
```

> 无头模式（`assets/system/workflow/headless.yaml`，用于 `mobile_bridge.smoke()` 与 CLI 调试）将 `PresentationWorker` 替换为 `HeadlessSinkNode`。

### 2.2 六层确定性标识体系（`core/messaging/turn_identity.py`）

全链路从会话到单次音频尝试采用 6 级严格层级标识，支撑回放定位、跨渲染器去重、多段保序与历史回档：

```text
session_id (历史目录 SHA-256) + SessionEpoch (关闭/回档/重掷/清屏递增)
  └─ branch_id ("main")
       └─ turn_id (服务内单调整数，关联持久化 history_turn_id = uuid4)
            └─ dialog_id (DialogIdentities 基于 history_turn_id 确定的 SHA-256)
                 └─ segment_index (TurnOutputQueue 为多段切分音轨赋予 0..k)
                      └─ playback_id (VoicePlaybackController 为单次播放尝试生成 uuid4)
```

---

## 3. 回合调度、并发控制与状态机

### 3.1 优先级与三级准入（`core/messaging/{turn_schedule,turn_agenda,chat_turn_service}.py`）

| 优先级 (`TurnPriority`) | 来源 (`source`) | 默认 TTL / 策略 |
| --- | --- | --- |
| `USER = 50` | `user` | 永不进 `TurnAgenda`；递增 `_user_inputs` 立即抢占等待中的宿主回合；开启 `interrupt_enabled` 时打断当前在播回合；可选经 `UserBatch`（空闲 `0.3–120s`，输入/组合态暂停计时）合并发送。 |
| `AGENT_QUESTION = 40` | `agent_question` | 无 TTL；被高优抢占时按到达顺序重新入队，经 `FirstOutputGate` 放行。 |
| `AGENT_REPORT = 30` | `agent_report` | 无 TTL；支持 `dedupe_key=attempt_id` 去重，经 `agent_report_gate` 放行。 |
| `PERCEPTION = 20` | `perception` | 默认 20s TTL；属 `QUIET_SENSITIVE_SOURCES`（免打扰时直接丢弃、允许沉默输出 `{"dialog": []}`）。 |
| `PROACTIVE = 10` | `plugin_prompt` | 默认 60s TTL；属 `QUIET_SENSITIVE_SOURCES`，额外受非阻塞 `BusyUserGate`（2s 缓存 OS 忙碌状态）节流。 |

宿主回合在送出前必须连续通过 **3 道准入检查点**：
1. **提交准入（`schedule_turn`）**：立刻淘汰过期、免打扰或用户忙碌的可选闲聊；仅当流水线、队列与 `UserBatch` 均空闲时派发带可撤销 `InputTicket` 的输入。
2. **出队准入（`LLMWorker` 调用 `admit_dequeued`）**：复核未关闭、未超时、免打扰世代未变、票据未撤销且未被用户或更高优回合反超（可选闲聊被反超直接丢弃；任务类回合重新入队）。
3. **首句演出准入（`PresentationWorker` 调用 `admit_presentation`）**：在回合首条对白（`is_reply_line`：角色台词或 `NARR`）真正上屏前最后一次复核；不通过时触发 `_stop(turn, discard=True)`（终态 `EXPIRED`，不写入历史）。

### 3.2 `TurnLifecycle` 状态流转与取消机制

```mermaid
stateDiagram-v2
    [*] --> Queued: submit / schedule_turn
    Queued --> Open: begin_turn() (抢占前任 -> SUPERSEDED)
    Open --> COMPLETED: generation_complete 且队列与播放归零
    Open --> SILENT: 静默源且 0 条输出
    Open --> FAILED: 生成异常或空输出
    Open --> REJECTED: TurnContextPipeline.admit_turn 拒绝
    Open --> EXPIRED: 第 3 检查点准入失败 (discarded=True)
    Open --> INTERRUPTED: 用户打断 / interrupt()
    Open --> SUPERSEDED: 新回合 begin_turn 覆盖旧回合
    Open --> CLOSED: 会话关闭
```

- **取消传播（`turn_cancel.py` & `turn_output.py`）**：
  - `CancelToken` 通过 `ContextVar`（`cancel_scope`）透传至导演与 TTS 阶段，在调用前后即时中断；`LLMManager.cancel_current_chat()` 同步中止底层适配器流。
  - `clear_turn_output(presentation_queue)` 清空被取消回合的残留输出，但保留 `outlives_turn(item)`（即携带 `session_epoch` 的后台异步 CG 及通知，由 `BackgroundCgJobs` 通过 `detached_queue` 投递，仅在 `SessionEpoch` 递增或 `turn.discarded` 时丢弃）。
  - 被打断且未 `discarded` 的回合，仅将已完成解析的台词前缀（`committed_raw`）提交至历史；`discarded` 回合零提交。
- **两阶段媒体保序（`dialog_media_pipeline.py` & `line_order.py`）**：
  - `DialogMediaWorker` 默认启用 `pipelined=True`：Stage 1 保持最多 1 条前瞻（遇到 `outfit` 换装指令时先排空 Stage 2 至 0，确保后续立绘查找看到新服装组），通过 `LineOrder.open()` 登记槽位；Stage 2（线程 `shinsekai-dialog-media-voice`）执行 TTS 与投递，最早未关闭槽位直写 `presentation_queue`，后续槽位输出暂存 `slot.held` 并在前槽关闭时严格按原始顺序释放，同时由 `PresentedOrder` 监测并告警任何乱序事件（`chat.order.misordered`）。

---

## 4. 播放控制、已听结算与流式事件协议

### 4.1 语音播放状态机（`audio_playback_controller.py`）

- `VoicePlaybackController` 维护单一活跃槽位（默认超时 300s），状态覆盖 `STARTING → STARTED → {FINISHED | INTERRUPTED | FAILED | TIMED_OUT}`；跟踪最近 64 个已结束 `playback_id` 及其 `renderer_id` 归属以过滤过期/非当前渲染器回执。
- `FrontendVoicePlaybackBackend` 发出 `tts.play`（携带 `playbackId`），前端播放启动时回报 `started`（联动 `AsrTurnPause` 暂停麦克风识别并记录首音延迟 `chat.latency.first_voice`），播放完成/打断/失败时回报终态；用户点击跳过时先标记 `settlement.skip_requested()` 再中断控制器。

### 4.2 播放已听结算（`playback_ledger.py` & `playback_settlement.py`）

- **已听判定规则**：`PlaybackLedger` 仅将 `SAID_STATES = {SHOWN, FINISHED, SKIPPED}` 视为用户已听（纯文本台词上屏即 `SHOWN`；用户主动跳过代表已读完并切下一句，计为 `SKIPPED`；播放失败/打断/超时/未播均计为未听；绝不做逐词截断）。
- **两阶段被覆盖结算**：当旧回合因新回合开始转为 `SUPERSEDED` 时，`PlaybackSettlement` 先发射一份临时结算快照（`final=False`）供新回合立即感知“上一轮只讲到了哪一句”；待舞台推进到新回合或进入空闲时再落盘最终结算（`final=True`），清除历史上的 `_playbackPending` 标记（包括已被压缩进 `FoldedReplies` 的记录）。
- **下游订阅者**：
  - `MemorySessionCapability._learn_settled_reply`：忽略临时结算，仅将最终 `said_content` 送入长期记忆提取（避免未说出口的台词变成角色“假记忆”）；
  - `PlaybackNoteTurnContextProvider`：缓存未听台词摘要，下轮对话经 `[Shinsekai:playback]` 告知角色被打断的位置；
  - `CharacterStateSessionCapability`：仅提交已听 `spoken_dialog_ids` 对应的导演心情变化。

### 4.3 流式事件、命令解耦、延迟探针与有序停机

- **事件协议（`event_sink.py`）**：`EVENT_PROTOCOL_VERSION = 1`，统一经 `build_event(seq, payload)` 封装并由 `BaseEventSink` 经 `application/chat/stage_events/dispatch.py` 折叠为重连快照；与 Bridge WebSocket 推送及 `ReplayRecorder` 共享同一折叠语义。
- **命令分发（`application/chat/runtime/commands.py`）**：`ChatCommandDispatcher` 以传输无关方式处理 24 条内置命令与能力扩展命令；回放激活期间自动阻断变更/推进类命令；历史清空与回档由 `@guarded_history_edit` 互斥保护后台数据库任务。
- **延迟可观测性（`application/runtime/latency/`）**：`TurnLatencyProbe`（`LATENCY_SCHEMA = 1`）零用户文本记录各阶段耗时（冷/热启动、首块、首句、首音、导演耗时、TTS 全段耗时与停止回执丢失率），可通过 `python -m application.runtime.latency.stats "logs/chat/*.jsonl"` 离线分析 P50/P95。
- **13 步弹性停机（`shutdown.py:shutdown_chat_runtime`）**：严格按序执行 `pre_shutdown(hold playback & close turn_service/ASR) → emit_session_closed → workflow.stop → settle_playback(finish) → services.close_runtimes → save_history（先于网络耗时钩子落盘）→ SDK shutdown hooks → plugin_shutdown → tts/t2i shutdown → save_background → close_all_session_stores → services.close → close_stream_sink`，每步独立容错。

---

## 5. 必须复用的既有抽象 & 常见反模式（Do / Don't）

### 必须复用（Do）

- **发起非用户输入回合**：统一调用 `ChatTurnService.schedule_turn(source=..., priority=..., ttl_seconds=..., dedupe_key=...)`，获得完整的 3 级准入、免打扰与抢占语义。
- **检查长耗时操作取消状态**：读取 `application/runtime/turn_cancel.py:current_cancel_token()`，在导演/TTS/网络阶段前中后及时退出。
- **扩展会话期生命周期或命令**：在 `application/chat/capabilities/` 新增 `BaseSessionCapability` 并在 `capabilities/__init__.py` 注册，通过 `command_handlers` 与 `TurnContextPipeline` 介入。
- **依赖“用户真正听到的内容”执行副作用**：订阅 `PlaybackSettlement` 最终结算（`final=True`），而非直接挂钩 `MESSAGE_ADDED`。
- **异步脱离当前回合生命周期的舞台输出（如后台 CG）**：使用 `detached_queue(q)` 并显式绑定 `PresentationMessage.session_epoch`。

### 常见反模式（Don't）

- **不要**在 `LLMWorker`、`DialogMediaWorker` 或 `PresentationWorker` 中绕过 `ChatTurnService` 直接往 `user_input_queue` 塞入未调度消息。
- **不要**把具体域逻辑（记忆、感知、资料库、关系、服装）直接 import 进 `application/chat/runtime/{session,startup,commands,stream_wiring}.py` 或 `llm_worker.py`（会被 `test_chat_runtime_boundaries.py` 拦截）。
- **不要**在 `application/chat/runtime/commands.py` 中处理 WebSocket `cmdId` / `cmd.ack` 信封（必须留在 `frontend_bridge_core/transport/chat_commands.py`）。
- **不要**在 `shutdown_chat_runtime` 中把 `save_history` 放到 `plugin_shutdown` 之后，防止网络或插件超时导致历史与结算丢失。
- **不要**在 `VoicePlaybackController` 重新引入本地 `pygame` 或后端直接出声的回退逻辑。

---

## 6. 相关文档

- [LLM 对话引擎、可插拔格式、工具与用量计量](LLM_ENGINE_AND_TOOLS_zh-CN.md)
- [聊天舞台、互动能力与伴聊子系统](CHAT_STAGE_AND_COMPANION_DESIGN_zh-CN.md)
- [Bridge 传输层、桌面壳与远程访问设计](../architecture/BRIDGE_DESKTOP_AND_REMOTE_ACCESS_zh-CN.md)
- [文档驱动舞台底座与会话行为 SDK（SessionBehavior）](../architecture/DOCUMENT_STAGE_AND_BEHAVIOR_SDK_PLAN_zh-CN.md)
- [Android 内嵌 Python 聊天运行时集成设计](../android/ANDROID_EMBEDDED_CHAT_RUNTIME_PLAN_zh-CN.md)
