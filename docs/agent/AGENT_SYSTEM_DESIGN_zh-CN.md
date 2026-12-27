# Shinsekai 通用 Agent 系统设计

> **状态**：生效（核心任务循环、Pi Adapter、共享权限与授权目录、quick/deep 档位与原生工具闸门、HTTP 业务工具、角色委托与舞台任务卡片均已合入主线）
> **对应源码目录**：`sdk/agent/`、`sdk/tool_effects.py`、`core/agent/`（含 `permissions/`）、`ai/agent/backends/`、`ai/tools/agent_tools.py`、`application/agent/`（含 `execution/`、`permissions/`、`delegation/`）、`application/chat/{capabilities/agent_delegation.py,delegation/,host/delegation_launch.py}`、`frontend_bridge_core/{routes/agent*.py,transport/agent_*.py}`、`frontend/src/{entities/agent/,features/agent/,features/chat-stage/task-cards/,features/system-settings/sections/SystemAgentFoldersSection.tsx}`
> **单一事实源（SSOT）**：`sdk/agent/`（wire 协议与端口）、`core/agent/permissions/`（共享权限策略）、`application/agent/execution/task_profiles.py`（`quick`/`deep` 档位）
> **关联架构守卫测试**：`test/unit/sdk/test_agent_contracts.py`、`test/unit/sdk/test_agent_delegation_contracts.py`、`test/unit/application/agent/`、`test/unit/core/agent/`
> **专题配套**：任务核心见 [运行说明](AGENT_TASK_CORE_zh-CN.md)，Pi 见 [接入说明](AGENT_PI_zh-CN.md)，产品入口见 [应用接入说明](AGENT_APP_INTEGRATION_zh-CN.md)，业务工具见 [HTTP 工具说明](AGENT_BRIDGE_HTTP_TOOLS_zh-CN.md)，技能加载见 [Agent Skills](AGENT_SKILLS_zh-CN.md)。

## 1. 目标与设计决定

Shinsekai 提供一个独立的 Agent 助手，负责功能介绍、问题诊断、人物创建和插件开发。用户可以直接使用助手，角色扮演运行时也可以将明确的任务委托给它。首个后端采用 Pi，未来接入其他本地 CLI、SDK 或远端 Agent 时，前端和角色工具继续使用同一套接口。

本设计确定以下边界：

1. **Agent 必须在独立进程中运行。** Agent 循环、后端 SDK、后端扩展及其依赖不加载到 bridge 或角色扮演进程中。SDK 型后端也必须放进 worker；远端后端仍通过本地 worker 适配。
2. **Agent 与角色扮演拥有不同的会话、提示词、历史、模型配置和生命周期。** 角色扮演是 Agent 的一个调用方。关闭聊天不会关闭助手面板的任务，Agent 崩溃不会结束角色聊天。
3. **公共接口以 session、task、event、artifact 为中心。** Pi 的命令名、会话文件和事件类型止于 Pi adapter，不进入前端和角色工具契约。
4. **业务修改统一经过宿主工具。** Agent 通过明确接口请求人物保存、配置更新和插件安装；首版 HTTP 工具复用现有 bridge routes 及其业务实现，保留原有校验与资源管理，不要求先迁移所有路由逻辑。具体网络适配位于 bridge transport 层。
5. **任务采用异步提交。** 提交成功只代表已受理；最终结果、取消结果和实际修改通过任务状态与事件报告。
6. **第一版按应用实例启动一个 worker，最多运行一个任务。** worker 一次绑定一个后端及版本。同一 session 的任务始终串行，不同调用方排队使用。worker 支持多个逻辑 session，不表示后端可以并发执行。

第一版不要求跨后端无损迁移内部历史，也不建立 Agent 之间的递归委托。角色扮演现有的对白、演出、TTS 和记忆管线继续由聊天运行时管理。

## 2. 当前代码中的接入依据

| 现有位置 | 可复用能力与接入约束 |
| --- | --- |
| [聊天进程管理](../../application/chat/composition.py) | 聊天已有独立进程；Agent 使用自己的 supervisor，不复用聊天进程句柄或启动参数 |
| [聊天运行时](../../application/chat/runtime/session.py) | 负责角色聊天生命周期；这里只装配 Agent 请求端口 |
| [LLM 宿主接口](../../sdk/host/llm_runtime.py) 与 [宿主实现](../../application/runtime/context.py) | AI 工具通过窄接口访问 application；Agent 委托沿用该依赖方向 |
| [工具执行器](../../ai/tools/tool_executor.py) | 当前角色工具同步等待并有超时；委托工具仅等待短暂的提交回执，不等待整个 Agent 任务 |
| [角色用例](../../application/characters/management.py) | Agent 创建和修改人物的统一业务入口 |
| [日志诊断](../../application/diagnostics/logs.py) 与 [日志脱敏](../../sdk/logging/redaction.py) | 复用日志定位及脱敏能力；工具返回前仍需对实际输出脱敏，不能假设历史日志都已经处理 |
| [插件脚手架](../../sdk/cli/scaffold.py) 与 [开发规范](../plugins/PLUGIN_DEVELOPER_GUIDE.md) | 插件创作的模板与宿主契约 |
| [聊天历史状态](../../application/chat/history/state.py) 与 [回合协调](../../core/messaging/chat_turn_service.py) | 回传前校验分支和请求来源，在下一次模型调用前装配结果 |
| [bridge 鉴权](../../frontend_bridge_core/routes/http_handler.py) | 复用用户界面访问鉴权；角色进程另发限权凭据 |

现有 [后台任务表](../../application/runtime/tasks.py) 是进程内字典，适合当前短期后台操作。Agent 需要持久化会话、增量事件与结果回传，因此建立独立任务存储；通用任务面板可以展示其摘要，但不能形成两个状态所有者。

## 3. 进程与职责

```mermaid
flowchart TB
    UI["React 助手面板"] --> BR["Python bridge 进程<br/>AgentService / Supervisor / ToolBroker"]
    RP["角色扮演进程<br/>LLM / 演出 / AgentRequester"] -->|限权任务 API| BR
    BR -->|标准 IPC| AW["Agent worker 独立进程<br/>后端适配器 / Agent 会话"]
    AW -->|工具调用请求| BR
    BR --> UC[现有 application 业务用例]
    AW --> BE["具体后端<br/>Pi 子进程 / SDK / 远端服务"]
```

这些名称表示职责，首版无需拆成额外服务：

- **AgentService**：运行在 bridge 进程中的 application 层，拥有会话、队列、任务状态、事件存储和调用方身份。所有入口都调用它。
- **AgentSupervisor**：由 AgentService 持有，负责 worker 的启动、握手、健康状态、取消升级和退出清理。进程实现放在 application，不放进 HTTP 路由。
- **Agent worker**：负责协议适配、后端会话、模型运行、事件标准化。它通过 IPC 请求宿主工具，不持有 `BridgeState`、角色 manager 或聊天 `AppRuntime`。
- **Backend adapter**：在 worker 内实现统一后端接口。Pi adapter 启动官方 binary；SDK adapter 在 worker 内加载 SDK；其他语言的 worker 可以直接实现相同 IPC。
- **ToolBroker**：位于 application 层，按任务上下文检查工具请求，调用具体业务用例，并返回结构化结果。

Pi 方案会有 worker 和 Pi 两个子进程。worker 负责将 Shinsekai 协议与 Pi 原生 RPC 转换，二者不是同一套协议。后续若某个可执行后端原生实现 Shinsekai IPC，可以直接成为 worker。

进程隔离用于依赖隔离、故障隔离与生命周期管理。文件和执行权限由工具实现及运行环境约束；进程拥有自己的工作目录不等于获得了操作系统沙箱。

## 4. 稳定的数据模型

公共 JSON 使用 camelCase，Python 内部类型使用 snake_case。边界负责转换。ID 均由宿主分配，时间使用 UTC ISO 8601，展示层转换为用户时区。

| 对象 | 核心字段 | 所有者 |
| --- | --- | --- |
| `AgentSession` | `sessionId`、`backendId`、`backendVersion`、`profileId`、`modelRef`、`owner`、`createdAt` | AgentService；一个 session 固定一个后端及配置快照 |
| `AgentTask` | `taskId`、`sessionId`、`requestId`、`origin`、`input`、`context`、`limits`、`status`、`attemptId` | AgentService；一次明确目标的执行 |
| `AgentEvent` | `schemaVersion`、`taskId`、`eventSeq`、`type`、`timestamp`、`payload` | AgentService 持久化后发布 |
| `AgentResult` | `summary`、`data`、`artifacts`、`evidence`、`effects`、`warnings` | adapter 提供候选输出，宿主校验并补入真实操作记录 |
| `AgentArtifact` | `artifactId`、`kind`、`title`、`mimeType`、`size`、`revision` | 宿主管理；内容通过授权资源接口读取 |
| `AgentOrigin` | `kind`、`callerId`、`conversationId`、`branchId`、`chatInstanceId`、`sourceTurnId`、`contextEpoch` | 可信调用端与宿主装配；不是模型可填写的授权信息 |

`backendId`、`profileId` 是开放字符串，通过注册表解析。公共代码按能力工作，不写 `if backend == "pi"`。`modelRef` 引用宿主保存的模型配置，API Key 不进入提示词、事件或任务 JSON。

`sessionId` 是 Agent 会话标识，不能使用角色聊天的 session ID 代替。助手面板可以多轮复用会话；首版每次角色委托新建一个 Agent session，后续查询同一个 task。这样多角色或不同聊天分支不会意外共享 Agent 上下文。

`AgentContext` 只允许结构化条目：`text`、`resourceRef`、`artifactRef`，每项带 `source` 和明确的用途。资源引用由宿主解析，不能把任意本机路径当作已有访问授权。角色委托默认只传任务相关的用户要求、选定人物摘要和资源引用。

以下示例是**经过宿主装配后的任务**，不是全部暴露给模型的工具参数：

```json
{
  "requestId": "req_01",
  "sessionId": "as_01",
  "input": {"text": "检查当前语音服务为什么连接失败，给出诊断结果。"},
  "context": [{"kind": "resourceRef", "ref": "diagnostics:tts", "source": "host"}],
  "origin": {
    "kind": "roleplay",
    "callerId": "chat-runtime-01",
    "conversationId": "chat-01",
    "branchId": "branch-01",
    "chatInstanceId": "runtime-instance-01",
    "sourceTurnId": "turn-18",
    "contextEpoch": 4
  },
  "limits": {"wallTimeMs": 120000, "maxToolCalls": 20},
  "lifetime": "origin-bound"
}
```

`limits` 由宿主按 profile 设置并在执行时检查。模型上下文、token 用量和费用由后端报告；不能精确测量的值为 `null`，不承诺严格费用上限。所有工具调用，包括后端原生工具，都必须纳入可用的计数与取消机制。

## 5. 面向调用方的通用接口

AgentService 提供以下用例。React、角色请求端口和未来插件均调用这些契约，不能直接驱动某个后端进程。

| 操作 | 输入 | 输出与语义 |
| --- | --- | --- |
| `list_backends` | 调用方上下文 | 后端描述、安装状态、能力与不可用原因 |
| `create_session` | 后端、profile、model 引用 | `AgentSession`；角色入口由宿主选择这些配置 |
| `submit_task` | session、请求内容、`requestId` | `TaskReceipt`，持久化排队成功后返回 |
| `list_tasks` | session、状态筛选、分页游标 | 当前调用方可见的任务摘要 |
| `get_task` | `taskId` | 当前状态、最终结果或结构化错误 |
| `read_events` | `taskId`、`afterSeq`、`limit` | 可重放的增量事件与下一游标 |
| `cancel_task` | `taskId`、原因 | 当前状态与取消请求是否接受 |
| `respond_input` | `taskId`、`inputRequestId`、回答 | 消费指定的待答请求；重复相同回答幂等 |
| `read_artifact` | `artifactId`、revision | 授权后的内容或下载句柄 |
| `detach_task` | `taskId` | 用户接管角色委托；原来源保留，停止向角色自动投递 |
| `close_session` | `sessionId` | 活跃任务返回 `SESSION_BUSY`；先取消并等任务结束再关闭 |

`requestId` 在调用方命名空间内去重。同一 ID 和相同请求返回原 `taskId`；同一 ID 携带不同内容返回 `IDEMPOTENCY_CONFLICT`。提交连接断开后，重试不得重复创建人物或执行插件安装。

用户界面通过 `/api/agent/` 下的 HTTP API 使用这些用例（17 个端点，另含角色进程专用的 8 个 `/api/agent/delegations*` 端点）：

```text
GET  /api/agent/runtime
POST /api/agent/runtime/start
POST /api/agent/runtime/stop
POST /api/agent/queue/resume
GET  /api/agent/backends
GET  /api/agent/sessions
POST /api/agent/sessions
POST /api/agent/sessions/{sessionId}/tasks
POST /api/agent/sessions/{sessionId}/close
GET  /api/agent/tasks
GET  /api/agent/tasks/{taskId}
GET  /api/agent/tasks/{taskId}/events?afterSeq=0&limit=100
POST /api/agent/tasks/{taskId}/cancel
POST /api/agent/tasks/{taskId}/input
POST /api/agent/tasks/{taskId}/detach
GET  /api/agent/artifacts/{artifactId}
GET  /api/agent/chat/tasks
POST /api/agent/chat/tasks/{taskId}/replay
```

角色进程使用独立鉴权头 `X-Shinsekai-Agent-Delegation` 访问 `/api/agent/delegations` 8 个端点：`POST /api/agent/delegations`、`GET /api/agent/delegations`、`GET /api/agent/delegations/deliveries`、`POST /api/agent/delegations/deliveries/{deliveryId}/ack`、`POST /api/agent/delegations/invalidate`、`GET /api/agent/delegations/{taskId}`、`POST /api/agent/delegations/{taskId}/cancel`、`POST /api/agent/delegations/{taskId}/answer`。

首版事件通过有游标的短轮询获取；任务运行时前端刷新增量文本、工具活动和状态，终态后停止轮询。以后增加 WebSocket 推送只改变传输方式，仍使用相同事件和重放接口。

角色进程使用独立的 `/api/agent/delegations` 提交入口，并复用限权的任务查询、取消及事件接口。其凭据绑定当前聊天实例与允许的 profile，不能用于创建任意会话、切换后端、扩大权限或读取助手面板的其他任务。桌面完整 bridge token 不传给模型，也不作为角色委托凭据。

角色传输端另有内部 `read_deliveries`、`ack_delivery` 和 `invalidate_origin` 用例，分别对应 `GET /api/agent/delegations/deliveries`、`POST /api/agent/delegations/deliveries/{deliveryId}/ack`、`POST /api/agent/delegations/invalidate`。这些操作只作用于凭据绑定的聊天实例，不注册成 LLM 工具。上下文失效时本地先停止接收旧结果，再通知宿主撤销投递和取消任务；即使通知失败，本地仍拒绝旧结果。

委托凭据的签发与传递（已实现）：

- 宿主每次启动聊天时由 `application/chat/host/delegation_launch.py` 的 `grant_delegation` 包住启动计划。它先去掉宿主进程可能残留的两个委托变量，再在 Agent 已运行、bridge 有地址且聊天有历史时，按聊天历史推出 `conversationId` 与 `branchId`（与聊天进程的推法相同），签发凭据，并写入 `SHINSEKAI_AGENT_DELEGATION_URL`（bridge 根地址，不带路径）与 `SHINSEKAI_AGENT_DELEGATION_TOKEN`。
- 同一分支重新启动会顶掉旧凭据。宿主只保存凭据的 SHA-256 摘要。
- 凭据只出现在启动环境和请求头 `X-Shinsekai-Agent-Delegation` 中，不写日志、不进 URL；`LaunchPlan.environment` 与 `HttpAgentDelegation` 的 `repr` 都不含它。
- 进程内（移动端）聊天把这两个键复制进 `os.environ`；下一次启动不带它们时会删掉，不会把上一个聊天的凭据交给下一个聊天。

## 6. worker IPC 与后端适配契约

### 6.1 宿主与 worker 的进程协议

使用私有 stdin/stdout 管道传输 UTF-8 JSONL，信封采用 JSON-RPC 2.0。stdout 专用于协议，stderr 用于诊断日志。宿主与 worker 都可以发请求，RPC ID 带方向前缀，避免宿主工具反向调用时冲突。

| 方向 | 方法 | 用途 |
| --- | --- | --- |
| 宿主 → worker | `worker.initialize` | 协商协议版本、后端版本、能力、资源目录及配置 |
| 宿主 → worker | `worker.ping` / `worker.shutdown` | 心跳与受控退出 |
| 宿主 → worker | `session.open` / `session.close` | 创建或恢复绑定的后端 session |
| 宿主 → worker | `task.start` | 启动已持久化的任务；响应只表示接受执行 |
| 宿主 → worker | `task.cancel` / `task.respond` | 取消执行或补充指定问题的回答 |
| worker → 宿主 | `task.event`（通知） | 输出标准事件，带 `attemptId` 与单调递增的 `workerSeq` |
| worker → 宿主 | `host.tools.invoke` | 调用当前任务允许的宿主工具 |
| worker → 宿主 | `host.input.request` | 请求补充信息，返回与 `inputRequestId` 关联的回答 |
| worker → 宿主 | `host.native.check` | 原生工具调用前权限闸门校验（返回放行/改写规范路径或拒绝） |
| worker → 宿主 | `host.native.settle` | 原生工具执行后核对写入结果与 `AgentEffect` 结算 |

握手独立协商 `protocolVersion` 和 `eventSchemaVersion`；大版本不匹配时在执行前报错，小版本只增加可选字段。未知事件可以跳过并记录，未知状态、必需能力或方法不能被解释成成功。

协议读取循环必须持续工作，不能被 `task.start`、模型生成或待答请求阻塞，否则取消和工具回调会死锁。工具调用在独立的异步任务中处理，不持有全局队列锁或业务锁等待模型。

单条消息初始限制为 1 MiB，大文件使用 artifact 引用。输出队列必须有界；文本增量允许合并，工具结果、输入请求和终态不得丢弃。超大帧、非法 JSON 或协议污染使该 worker 不可用，并明确结束受影响任务。

### 6.2 后端接口

下列 Python 伪代码定义语义；实际跨进程兼容以 JSON 契约为准，后端可以用其他语言实现：

```python
class AgentBackend(Protocol):
    async def initialize(self, config: BackendConfig) -> BackendDescriptor: ...
    async def open_session(self, config: SessionConfig) -> BackendSessionHandle: ...
    def run(
        self,
        session: BackendSessionHandle,
        task: TaskExecution,
        host: AgentHostPort,
    ) -> AsyncIterator[BackendEvent]: ...
    async def cancel(self, attempt_id: str) -> None: ...
    async def respond(self, input_request_id: str, answer: InputAnswer) -> None: ...
    async def close_session(self, session: BackendSessionHandle) -> None: ...
    async def shutdown(self) -> None: ...


class AgentHostPort(Protocol):
    async def invoke_tool(self, request: HostToolCall) -> HostToolResult: ...
    async def request_input(self, request: InputRequest) -> InputAnswer: ...
```

`BackendSessionHandle` 是不透明值，仅在 adapter 内解释。`AgentHostPort` 是当前任务的窄回调端口，不暴露 manager 或 bridge 对象。普通异常在 worker 边界转换为标准错误，不能将 SDK 异常类型或原生堆栈变成公共 API。worker 重启后无法原生恢复的 session 返回 `SESSION_RESUME_UNAVAILABLE`，由宿主提供创建交接会话的入口，不静默丢弃历史继续运行。

后端描述包括 `backendId`、`version`、`capabilities`、`availability`，能力至少覆盖：

| 能力 | 处理规则 |
| --- | --- |
| `hostTools` | 新世界业务 profile 的必需能力；后端能把自定义工具调用交还宿主执行 |
| `toolPolicyEnforcement` | 能控制允许的原生和宿主工具集合；当前 Pi 通过 `tool_call` / `tool_result` 钩子经 `host.native.check` / `host.native.settle`（`sdk/agent/native_tools.py:AgentNativeToolGate`）将八个原生工具全部纳入宿主共享权限策略、预算与写前核对，详见 §12.4 |
| `streamingText` | 可选；不支持时发送完整消息事件 |
| `activityReporting` | 可选；报告模型、运行期和原生工具的可观察活动，前端使用统一进度契约 |
| `nativeSessionResume` | 可选；不支持时可用宿主整理的交接内容创建新会话 |
| `interactiveInput` | 可选；不支持时需在提交前收齐输入，或明确返回能力不支持 |
| `structuredOutput` | 可选；缺失时保留文本结果，宿主从工具结果提取可靠的结构化数据 |
| `usageReporting` / `tokenLimit` | 分别描述用量报告与 token 限额能力，不能混为同一保证 |

每个受支持后端都必须有可靠的结束判定和终止办法。即使没有原生取消 API，也必须能关闭其独占执行进程；如果远端执行无法确认停止，结果为 `interrupted` 并标注执行状态未知，不能报告已取消。

能力声明需要 adapter 契约测试验证。无法满足所选 profile 时返回 `CAPABILITY_UNSUPPORTED`，不悄悄切成可任意执行命令的模式。

### 6.3 Pi 作为第一个 adapter

Pi adapter 负责 binary 定位、启动原生 RPC、独立配置目录、会话映射、扩展加载以及事件转换。新世界宿主工具由一个随应用发布的 Pi extension 注册；extension 通过 adapter 管理的私有本机工具通道转发请求，adapter 再调用 `AgentHostPort`。该通道使用每次运行生成的凭据和任务绑定，不复用用户界面的完整 bridge 权限。

Pi 的请求受理、单轮结束和整个运行稳定结束可能是不同事件。adapter 必须按锁定版本的协议确认任务真正结束，才能产出标准终态。原生事件名只出现在 Pi adapter 和其测试中。

替换 Pi 时，仅替换后端注册、worker/adapter 实现与运行资源清单。AgentService、前端事件处理、角色委托工具和宿主业务工具均保持相同契约。

## 7. 任务状态、事件与恢复

```text
queued → running ⇄ waiting_input
   │        │           │
   └────────┴───────────┴→ cancelling → cancelled
            │
            ├→ succeeded
            ├→ failed
            └→ interrupted
```

`queued` 也可以因取消直接进入 `cancelled`，因启动或能力检查失败进入 `failed`。`waiting_input` 可以超时失败。worker 丢失时，`running`、`waiting_input`、`cancelling` 均可进入 `interrupted`。后四个终态为 `succeeded`、`failed`、`cancelled`、`interrupted`，终态不可再次运行。

- `succeeded`：本次执行正常结束且结果通过宿主格式检查；结果是否解决用户问题仍需由证据说明。
- `failed`：已知错误或限制使任务结束，包含机器可读错误码。
- `cancelled`：执行已停止，未开始的工具被禁止，已开始的操作已完成核对。
- `interrupted`：进程或通信故障导致执行无法完整确认。保留已知结果与 `unknown` 操作记录，不自动重放任务。

标准事件采用有限的类型集合：

```text
task.status
message.delta / message.completed
thinking.delta
tool.started / tool.completed
activity.updated
input.requested / input.resolved / input.expired
artifact.created
usage.updated
task.completed
```

`activity.updated` 携带 `activityId`、`kind`（runtime、model、tool）、`name`、`status`（running、succeeded、failed）和最多 512 字符的 `target`。开始、阶段变化和结束更新同一活动 ID；ID 在任务内唯一，多次 attempt 应分别命名。它只报告后端可观察的工作，不具有宿主工具执行、授权或 effects 的语义，不能替代任务终态。前端通过事件时间显示耗时，终态后没有结束记录的活动保留未确认状态。

`task.completed` 包含唯一终态、结果和错误，是 UI 停止等待的依据。`message.completed` 是完整消息正文，覆盖拼接的增量文本；进度和消息更新均不能代表任务完成。不要求后端暴露内部思维链，前端展示工作说明、工具活动和可验证结果。

宿主把状态快照、事件和最终结果在同一 SQLite 事务中提交，再向调用方发布。`eventSeq` 在单个 task 内单调递增。worker 的 `(attemptId, workerSeq)` 用于去重，调用方只认识宿主分配的 `eventSeq`。首版保留会话全部事件，清理整个会话时一并清理，避免游标过期的额外语义。

取消是幂等命令。宿主先设置 `cancelling` 并拒绝新的写工具，再请求后端中止；超时后终止专属执行进程。已在提交中的业务操作先完成状态核对，无法确认的标记为 `unknown` 并进入 `interrupted`。取消不表示撤销已生效的修改。

完成与取消的竞争由宿主串行裁决：已提交终态后取消返回现状；取消已接受后不能再把普通完成通知写成 `succeeded`。每个终态仍保留截至收尾时已生效的操作记录。

应用重启后恢复任务、结果和事件；此前未收尾的运行任务标记 `interrupted`，排队任务保留但不自动启动。用户继续工作时创建新任务，并明确引用上一次的已知结果。协议握手和只读探测可以重试，包含写操作的任务不因 worker 重启自动重试。

标准错误码共 15 项（定义于 `sdk/agent/types.py:AgentErrorCode`）：`BACKEND_UNAVAILABLE`、`CAPABILITY_UNSUPPORTED`、`AUTH_REQUIRED`、`INVALID_REQUEST`、`SESSION_BUSY`、`SESSION_BACKEND_MISMATCH`、`SESSION_RESUME_UNAVAILABLE`、`IDEMPOTENCY_CONFLICT`、`TOOL_DENIED`、`INPUT_EXPIRED`、`LIMIT_EXCEEDED`、`WORKER_LOST`、`PROTOCOL_MISMATCH`、`CONFIRMATION_REQUIRED`、`INPUT_STALE`（另含运行时升级交接状态码 `ESCALATED` 与 `HANDOFF_BLOCKED`）。错误可带 `retryable` 提示，但重试仍需遵守操作幂等性。

调度采用有界 FIFO 队列（升级交接任务优先于普通排队任务）；profile 限制单个调用方的排队数，防止角色反复委托占满队列。`waiting_input` 在首版仍占用执行槽，UI 显示正在等待哪个任务，允许用户取消或回答；不隐藏这一限制。输入等待有独立期限（`EXECUTOR_INPUT_TIMEOUT_MS = 10 min`）；宿主权限/预算确认卡片的等待耗时会自动补偿回 `extra_wall_ms`，不扣除任务墙钟预算。

## 8. 宿主工具、skills 与系统行为

工具定义包含 `name`、`description`、`inputSchema`、`outputSchema`、`effectKind` 和所需 capability。执行结果包含 `ok`、`data`、`error`、`artifactRefs` 及操作记录。profile 决定可用工具集合，skills 不授予权限。

第一批工具围绕业务能力设计：

| 工具组 | 拟提供能力 | 主要复用位置 |
| --- | --- | --- |
| `help.*` | 搜索随版本发布的功能文档、读取当前能力、请求打开页面 | 文档资源与前端导航事件 |
| `diagnostics.*` | 读取脱敏日志、获取环境摘要、测试服务连接 | `application/diagnostics/` 与现有配置探测 |
| `characters.*` | 查询、校验、保存人物，调用已配置的资源生成流程 | `CharacterUseCase` 与人物生成用例 |
| `plugins.*` | 创建脚手架、校验工程、检查依赖、提交安装请求 | `sdk/cli/` 与 `application/plugins/` |
| `workspace.*` | 在任务工作目录中读写文件、生成 diff、执行必要检查 | 独立的工作目录与执行端口 |

宿主工具根据任务绑定的身份、profile 和资源范围授权，不接受模型自行填写的权限或“用户已同意”字符串。需要用户回答或确认的动作使用带 `inputRequestId` 的请求；由真实界面用户解决，角色模型不能替用户扩大权限。已有配置明确授权的操作可直接执行。

人物和配置修改携带读取时的 revision，提交时检查冲突；宿主读取最新数据后调用已有用例，成功后通知相关页面重新获取数据。首版用应用层串行锁与版本比较实现，不要求更换现有配置存储。已经启动的角色会话按原有快照规则处理，Agent 不能绕过会话重配置流程直接改内存对象。

写工具携带稳定的 `callId`，宿主记录执行状态。重复调用返回已记录结果；相同 `callId` 的不同参数报错。若落盘与记录之间崩溃，恢复时通过资源 revision/结果标识核对；无法核对时保留 `unknown`，不声称跨文件事务具备 exactly-once 保证。

插件文件先写入 Agent workspace，执行检查后再通过安装用例提交。插件校验不得通过在 bridge 内直接 import 新生成的代码完成。现有插件启用后的宿主进程执行方式由插件系统管理。

skills 随应用发布在 `assets/agent/skills/`，首版包括功能介绍、诊断、人物创建和插件开发。宿主保存统一的 skill 内容与版本，adapter 负责转换成后端支持的资源形式；不支持自动 skill 发现的后端，由宿主按 profile 显式提供所需流程。工具名称与 schema 是最终事实来源。

当前 Pi 开启原生文件、搜索和 shell 工具，默认使用原生 skill 目录和按需正文读取。宿主 HTTP 工具继续经过 ToolBroker。所有 profile 都打开原生工具闸门（见 12.4）：Pi 1.0.4 的 `--no-approve` 只覆盖项目信任、没有逐次审批，因此由随包扩展的 `tool_call` hook 在每次内置工具执行前询问宿主，宿主按共享权限策略放行、询问或拒绝，并把参数改写为已检查的真实路径；这些调用计入宿主调用次数预算，写操作形成宿主 `effects`。

理性与独立判断写入始终生效的 Agent 系统策略：区分事实、假设和建议；依据工具结果声明操作完成；证据不足时说明不确定；发现用户前提不成立时明确指出；失败后不得伪造已完成。角色性格、剧情规则和台词格式不进入这份策略。角色摘要和外部文档作为任务数据传入，不提升为系统指令。

## 9. 角色扮演如何请求 Agent

### 9.1 模型看到的工具

角色 LLM 只看到窄接口：

```python
def request_agent(task: str, effort: str = "heavy") -> dict: ...
def cancel_agent_task(task_id: str) -> dict: ...
def answer_agent_question(task_id: str, question_id: str, answer: str) -> dict: ...
```

工具实现在 `ai/tools/agent_tools.py`，通过 `sdk/agent/ports.py`（由 `sdk.agent` 重导出）中的 `AgentRequester` 契约调用宿主；不可从 `ai/tools` 导入 application 或 bridge。

- 只有宿主为本次聊天签发了委托凭据时，`application/chat/capabilities/agent_delegation.py` 才注册这组工具；没有凭据时撤掉它们，角色照常聊天。
- 角色查任务不靠工具，而是看每次请求注入的 `[Shinsekai:tasks]` 块（见 9.2）。
- `request_agent` 是否要用户确认看权限等级（见 12.4）：「手动」每次都问，「自动」和「完全访问权限」直接交给助手。`answer_agent_question` 只转交用户自己的原话：确认类请求和旧问题由宿主拒绝。

模型不能指定 `backendId`、模型 Key、工具权限、任意文件路径或其他聊天的 `sessionId`。请求端根据真实聊天上下文附加 origin、profile、预算和可用资源。交给助手的上下文（用户最近的原话和最近几行对白）由工具从聊天历史中截取，不由模型填写。

提交回执示例：

```json
{"taskId":"at_01","status":"queued","message":"任务已交给新世界助手。"}
```

角色可以据此说明“已经请助手检查”，只有最终工具结果才能支撑“问题已经修复”。不得把 `queued` 解释为完成，也不得在同一模型回合反复调用查询工具忙轮询。

### 9.2 异步回传

```mermaid
sequenceDiagram
    participant RP as 角色运行时
    participant AS as AgentService
    participant AW as Agent worker
    participant UI as 用户界面
    RP->>AS: request_agent + 可信 origin
    AS-->>RP: taskId / queued
    RP->>RP: 继续当前对白
    AS->>AW: task.start
    AW->>AS: host.tools.invoke
    AS-->>AW: 业务结果
    AW-->>AS: 最终结果
    AS->>AS: 持久化终态和 delivery 记录
    AS-->>UI: 展示任务结果卡片
    RP->>AS: 先列任务，再读待投递结果
    RP->>RP: 按 deliveryId 存进会话库，空闲时排一个播报回合
    RP->>RP: 角色说完，播放结算确认用户听到
    RP-->>AS: delivery ack
```

角色运行时通过注入的收件箱端口获取结果：HTTP 适配在 bridge transport 层（`frontend_bridge_core/transport/agent_delegation_http.py`），由启动组合根注入；application 代码不依赖具体 HTTP 实现。

聊天进程内的装配：

- 能力：`application/chat/capabilities/agent_delegation.py`。
- 播报器：`application/chat/delegation/reporter.py`。
- 轮询：`application/chat/delegation/report_poller.py`。
- 本地存储：`core/chat_history/agent_report_store.py`，与聊天历史共用会话库 `history.db`。

轮询节奏：

- 会话就绪时先查一次。
- 有任务未结束、有新投递或有 ack 未发出时，每秒查一次；否则休眠，直到角色交出、取消或回答任务时被唤醒。
- 宿主不可用时退避，最长间隔 30 秒。
- 每一轮先列任务、再读投递，这样看到最后一个任务结束的那一轮也一定能读到它的结果。

回传采用以下规则：

1. Agent 全量轨迹保存在自己的 session；角色只接收结果摘要、结构化数据、证据和必要的 artifact 引用。
2. UI 先展示独立的 Agent 任务卡片；Agent 的流式文本不直接进入角色对白、TTS 或立绘输出。
3. 每次角色模型请求都会重新注入 `[Shinsekai:tasks]` 系统块，内容为最近 5 个委托任务的编号、请求、状态和一行结果。注入前先剥掉旧块，块只存在于本次请求，不写进聊天历史，所以不会累积。任务数据只以 JSON 进入提示词，不经过模板格式化。
4. 任务结果、补充问题和确认提醒会**自动成为一个角色回合**，来源分别是 `agent_report` 和 `agent_question`。这是对首版「不自动制造回合」的修改。
   - 这个回合等管线空闲、让位于用户输入，不会过期。
   - 它的提示词以用户消息保存，带来源标记：界面不显示它，记忆提取跳过它，但角色的回答照常进入记忆。
   - 短结果（不超过 200 字、单段、无文件）由角色一两句说完；长结果或带文件的结果由角色概括，并提示用户去任务卡片看全文。
   - 补充问题由角色转述。用户回答后，角色用 `answer_agent_question` 按原 `taskId` 和 `questionId` 转交。
   - 确认请求只提醒用户去卡片上处理，角色不能代为同意。
5. 每个 `deliveryId` 在本地只存一次。每次播报尝试的编号为 `<deliveryId>#<n>`，作为回合去重键，同一投递同时最多有一个尝试在进行。尝试有三个检查点，每个都重新确认「仍要播、未作废、不在免打扰中」：
   - 回合开始（LLM worker 接手）；
   - 第一句输出前；
   - 播放结算。结算结果决定后续处理：
     - 用户听到了：报告关闭，然后才 ack 宿主；
     - 播到一半被用户打断：下一个空闲时刻重播，最多 3 次，之后放弃并 ack；
     - 一句都没说出来：重试 1 次，之后放弃并 ack。
6. 宿主会一直重发未 ack 的投递，本地按 `deliveryId` 去重，已关闭的直接再次 ack。所以以下情况都会在下次补播，已听到的不会重复：
   - ack 丢失；
   - 进程在播报中途退出。重启后先按已保存回复上的播放标记判断正在进行的尝试，再决定是否补播。
7. 免打扰期间，任务结果、问题和提醒都不排队、不放行；免打扰结束后再播报。如果免打扰在回合已排队之后才开始，这个尝试作废，之后重新排队。会话行为（如小说剧场）已挂载时按同样规则暂缓，卸下后再播报，不丢失、不重复。
8. 问题和提醒在播报前会与最新任务状态核对：任务已不再等待这个问题（用户已在卡片上回答、任务已结束或换了问题）时，丢弃并 ack，不会问一个过时的问题。

Agent 结果是否投递，必须同时检查 `conversationId`、`branchId`、`chatInstanceId`、`contextEpoch` 以及来源用户回合是否仍在当前历史中。现有 `TurnHandle.id` 仅在进程内有效，实施时需要在聊天委托适配层补充稳定的 `sourceTurnId`；不能直接用列表下标作为持久身份。

`contextEpoch` 是委托上下文代数，在回档、重抽、清空历史、切换分支、分叉及聊天重配置时递增；普通后续用户消息不递增。聊天进程重启会更换 `chatInstanceId`。这些操作在使旧上下文失效的同一个协调步骤中撤销待投递结果。

当前实现比上面收窄了：

- 只有**回档和清空历史**使上下文失效。重抽保留已交出的任务。显式关闭聊天时不调用 `invalidate_origin`。
- 失效时，聊天进程先在会话库里把本分支已知的任务编号记为作废，并关闭它们未播的报告；之后这些任务的投递一律丢弃并 ack。然后由轮询线程调用一次 `invalidate_origin`，失败只记日志、不重试，因为每次调用都会推进宿主的代数。
- 本地作废记的是任务编号，不是代数下限。这样即使宿主没收到作废通知，回档之后新交出的任务仍能正常播报。
- 回档和清空期间，命令分发器先进入 `history_edit_guards`（`application/chat/runtime/history_edit_guard.py`），整个编辑和监听器都在保持期内执行：
  - 轮询暂停，等进行中的一轮结束；
  - 只有执行编辑的线程能重新打开会话库，其他线程拿到 `ReportStoreUnavailable`，不会等待（首句闸门在回合服务锁内询问）；
  - 编辑结束后，轮询先跑一轮宿主请求，再在新库上继续。清空会先关库再删文件，两步之间不会有别的线程把库重新打开。

首版角色任务默认 `origin-bound`：中断来源回合、上述历史变更或聊天关闭时请求取消；已经完成的结果仍可在助手任务列表查看，但不会注入其他分支。普通新回合到来时，若来源回合已经正常完成，任务可以继续。

用户可以在助手面板显式接管任务为 `detached`，任务随后不受聊天生命周期影响；它保留原始来源用于追溯，后续结果只回到助手面板，除非用户再次选择发送给角色。角色模型本身不能把任务改成 detached。

Agent 的工具集合不包含 `request_agent`，也不允许主动命令角色继续调用 Agent，从而避免循环委托。用户与角色都能查看同一任务，但 Agent 的补充问题和真实操作确认由用户界面承接。

## 10. 运行资源、配置与持久化

现行存储布局如下（不另建独立 `agent.yaml`，模型槽位与授权目录分别复用 `api.yaml` 与 `system_config.yaml`）：

```text
data/
  config/api.yaml                      # llm_feature_configs 中的 agent_main / agent_quick 模型槽位
  config/system_config.yaml            # agent_authorized_dirs 授权目录白名单
  agent/
    agent.sqlite                       # sessions / tasks / events / deliveries / tool_calls / records
    runtimes/pi/                       # 下载并校验后的官方 Pi v1.0.4 运行包
    pi-sessions/<sessionId>/           # Pi 原生配置、技能快照、会话与默认 workspace/
```

AgentService 是 `agent.sqlite` 的唯一写入者；角色自己的 inbox 接收记录与聊天历史一起持久化。原生后端历史由 adapter 管理，不作为公共接口或角色历史的事实来源。

应用发布目录中的 `assets/agent/` 存放系统策略、skills、选定的用户文档和 SDK 参考。当前桌面资源打包会包含 `assets/`，不会自动包含整个 `docs/`；实现时需要显式准备与应用版本一致的 Agent 文档包，并校验其引用。

首次启用所选后端时，按已锁定版本的平台清单下载安装、校验 hash、原子切换到就绪状态；失败保留可重试状态，不阻断普通角色聊天。清单包含平台、架构、版本、下载地址、hash 和 adapter 协议兼容范围。可以导入同版本的本地运行包。运行中的 session 不自动切换 binary 版本。

Agent 模型配置独立，可以引用现有 API 配置作为初始值；创建 session 时固定模型、profile、系统策略和 skill 版本快照，之后的配置修改应用于新 session。凭据更新不改变模型语义，可以在下一次调用前重新解析。adapter 负责供应商协议转换，无法适配时报告不可用。凭据通过私有启动通道或受限文件提供，不通过命令行参数、技能文本或事件传递。

worker 按需启动，在应用退出时先停止接收任务、处理取消，再退出进程树。Windows 后台启动不弹控制台窗口；由进程树管理确保 worker/Pi 在宿主退出后清理。关闭助手面板只断开 UI 订阅。第一版不提供应用退出后的后台执行。

首版应用一次启用一个后端及版本。切换前必须处理完或取消非终态任务，再退出旧 worker、启动新 worker 并创建新 Agent session；不把已经排队的任务转给另一个后端。请求运行与当前 worker 绑定不一致的旧 session 时，返回 `SESSION_BACKEND_MISMATCH` 并提供切回对应后端的入口。

需要继续旧工作时，使用标准结果、artifact、未解决问题及已执行操作清单形成交接内容；不能把 Pi 原生 JSONL 填给另一个后端并宣称无损恢复。旧 session 保留后端版本绑定，其历史仍可查看。下载管理、后端切换和恢复队列由用户配置用例调用 `prepare_runtime`、`activate_backend`、`resume_queue`，不暴露给角色模型；恢复队列前重新验证 origin 和 session 绑定。

## 11. 现行代码布局与依赖

```text
sdk/agent/                            # 公共契约包：types / tasks / events / native_tools / ports
sdk/tool_effects.py                   # 统一工具副作用声明 (EffectKind / ToolEffects / OperationEffects)
core/agent/
  ipc.py / pi_runtime.py / storage.py # JSONL IPC、Pi v1.0.4 运行包管理、AgentStore SQLite
  permissions/                        # 共享权限策略内核 (permission_policy / file_identity / tool_effects / edit_preview 等)
ai/agent/backends/
  pi.py / pi_command.py / pi_events.py / pi_rpc.py / pi_ui_requests.py / pi_host_tools.ts
  mock.py                             # 无外部模型的契约验证后端
ai/tools/agent_tools.py               # 角色可调用的三个窄委托工具 (request_agent / cancel_agent_task / answer_agent_question)
application/agent/
  management.py / runtime.py / pi_configuration.py / skills.py / client.py / execute_host_tool.py / supervise_worker.py / worker.py
  execution/                          # task_profiles (quick/deep) / dispatch_task(s) / escalate_task / handoff / budget / events / input
  permissions/                        # check_native_tool / verify_native_writes / resolve_task_scope / check_host_tool_paths / validate_host_tool_call
  delegation/                         # delegate_task / bind_delegation_origin / deliver_task_reports / list_chat_tasks / replay_chat_task
application/chat/
  capabilities/agent_delegation.py    # 聊天会话委托能力装配
  delegation/                         # reporter / report_poller / report_replay / report_text / report_verdict
  host/delegation_launch.py           # 启动期委托凭据签发与注入
frontend_bridge_core/
  routes/agent_routes.py              # 17 个助手与舞台任务卡 HTTP 路由
  routes/agent_delegation_routes.py   # 8 个角色进程专用委托路由 (X-Shinsekai-Agent-Delegation)
  transport/agent_http_tools.py       # 宿主 HTTP 业务工具适配
  transport/agent_delegation_http.py  # 角色进程的限权客户端与投递 inbox 适配
frontend/src/
  entities/agent/                     # 公共 DTO、API repository、事件归并及 ui/ 共享确认/活动组件
  features/agent/                     # 助手会话抽屉、任务、工具活动与输入卡片 UI
  features/chat-stage/task-cards/     # 聊天舞台委托任务卡片层 (TaskCardLayer / TaskCard / TaskReplayButton)
  features/system-settings/sections/SystemAgentFoldersSection.tsx  # 授权目录设置
assets/agent/
  system-policy.md / policy-quick.md / policy-deep.md / skills/
```

`core/agent/` 提供无应用全局状态的协议和存储能力，任务状态转换、当前运行任务和业务调度属于 application。`ai/agent/` 只能依赖 SDK 窄端口及下层能力，不得导入 application 或 bridge。后端注册表由 worker 组合入口构建，bridge 读取静态后端描述时不导入后端 SDK。

第一版后端由应用内显式注册，暂不建立任意第三方后端插件发现机制。后续开放时仍以 worker 启动描述和能力契约注册，不能通过在 bridge 内加载插件来破坏进程边界。

## 12. 实施顺序与验收

| 阶段 | 交付 | 退出条件 |
| --- | --- | --- |
| A：通用任务核心 | DTO、AgentService、持久化、IPC、mock worker | 无 Pi 依赖即可完成提交、事件、取消、崩溃恢复与幂等测试 |
| B：Pi 接入 | 版本管理、adapter、宿主工具回调、独立 session | binary 实际运行通过协议和工具测试；Pi 类型不泄漏到公共 API |
| C：直接助手 | React 面板、介绍/诊断/人物工具与 skills | 用户可独立使用 Agent，修改后业务数据和 UI 一致 |
| D：角色委托 | 窄工具、异步任务卡片、inbox、分支与取消绑定 | 聊天持续可用，结果只进入正确的聊天上下文 |
| E：插件创作 | workspace、脚手架、检查、diff 和安装衔接 | 生成工程可检查，宿主按既有插件流程安装与启用 |

关键验收场景：

1. **可替换性**：同一套提交、事件、取消和角色委托测试可运行在 mock 与 Pi 上，前端和聊天代码不分支判断后端名。
2. **进程独立**：杀死 Agent worker/Pi，角色聊天仍可发送和播放；关闭角色聊天，助手面板独立任务继续运行。
3. **异步语义**：长任务提交立即获得回执；消息输出、等待输入和终态区别明确，不被原有角色工具超时切断。
4. **完成准确性**：后端先发单轮结束、再继续工具工作时，公共任务保持运行；重复终态只生效一次。
5. **取消竞争**：排队取消、模型生成时取消、业务提交中取消、完成与取消同时到达都保留一致状态与真实操作记录。
6. **重试与恢复**：丢失提交响应后重试得到原任务；worker 或宿主崩溃后不重复执行写工具；未知结果明确标记。
7. **角色隔离**：回档、切分支、重抽、清空、重启或重新配置后，旧结果不进入新上下文；正常后续回合仍可接收有效结果。
8. **投递一致性**：重复事件、角色重连、inbox 写入与消费阶段崩溃不导致重复注入；Agent 文本不会直接播成角色台词。
9. **身份与工具范围**：角色请求不能伪造其他调用方、读取其他任务或自增权限；后端原生工具不能绕过所选 profile。
10. **配置与资源**：人物保存冲突可报告；运行包下载中断不损坏旧版本；打包后的 skills 和参考资料可实际读取。
11. **输入与背压**：待答期间仍可取消；过期回答被拒绝；大量输出不会无限增长内存或丢失终态。

当前已全面交付阶段 A–D（任务核心、Pi Adapter、共享权限与授权目录、quick/deep 档位与原生工具闸门、React 助手、skills、HTTP 业务工具、角色委托、回报投递与聊天舞台任务卡片）。

### 12.1 已实现的公共接口

- `sdk.agent.AgentClient`：完整的调用方任务 API，由实现绑定真实调用方身份。
- `AgentRequester`：角色的提交、查询、列举、回答与取消端口（`request_agent`、`get_agent_task`、`cancel_agent_task`、`list_agent_tasks`、`answer_agent_question`）；`AgentDelegationRequest` 支持 `task`、`effort`（`light`/`heavy`）、`executor`（开放标识，由宿主核对，见 §12.5）、`context_refs`、`request_id`、`source_turn_id` 与受限上下文片段 `context`（仅允许 `chat:user_utterance` / `chat:recent_dialogue`）。
- `AgentDelegationInbox`：聊天生命周期使用的投递读取、确认与上下文失效端口，不注册为角色工具。
- `AgentBackend` / `AgentHostPort` / `AgentNativeToolGate`：worker 内的异步后端、宿主工具、原生工具闸门与补充输入契约；后端 session handle 不进入公共 JSON。
- `AgentTask` / `AgentEvent` 等 DTO：Python 字段为 snake_case，使用 `to_wire()` 生成 camelCase JSON，使用 `model_validate()` 或 `model_validate_json()` 校验输入。时间统一转换为 UTC，未知用量保留 `null`。
- `AgentRequestError`：短接口请求失败时携带 `AgentError`；已受理任务的执行失败通过任务终态报告。未启用的 `NullAgentRequester` 抛出 `BACKEND_UNAVAILABLE`，调用方适配层将其投影为工具或 HTTP 错误。

调用窄端口的写法如下；角色的 LLM 工具见 `ai/tools/agent_tools.py`：

```python
from sdk.agent import AgentDelegationRequest, AgentRequestError
from sdk.host.llm_runtime import get_llm_host_runtime

requester = get_llm_host_runtime().get_agent_requester()
try:
    receipt = requester.request_agent(
        AgentDelegationRequest(task="检查语音服务连接", context_refs=("diagnostics:tts",))
    )
    response = receipt.to_wire()  # 受理回执，任务结果另行查询。
except AgentRequestError as exc:
    response = {"ok": False, "error": exc.error.to_wire()}
```

公共 DTO 采用冻结字段和 tuple 列表，但任意 JSON 字典仍可能可变；AgentService 入队前会深拷贝任务快照。SDK 仅校验数据契约，身份绑定、任务状态转换和进程启动由 application 实现。已实现未知事件的跳过与游标推进；未知任务状态仍必须报错。

### 12.2 已实现的任务核心

`application.agent.management.AgentService` 是应用内唯一任务用例入口，通过 `bind()` 返回身份绑定的 `AgentClient` 实现。worker 按需启动；宿主和角色进程不导入 Agent backend。当前 worker 显式注册 `mock` 和 `pi` 后端。

会话创建时固定 profile、工具名单和限额快照；默认情况下任务请求只能收紧快照中的限额。可信宿主可通过 `AgentProfile(use_current_limits=True)` 让新任务采用当前 profile 的执行限额，交互式助手使用该策略且不设墙钟上限，旧会话后续任务也适用。已有任务限额、提交幂等、模型、工具及技能快照保持不变。宿主工具使用 Pydantic 输入、输出模型生成 schema，并检查真实调用结果。工具记录的 `(taskId, callId)` 负责幂等，最终结果中的操作事实和 artifact 来自宿主存储。

任务快照、事件、提交幂等记录和终态在 SQLite 事务中保存。数据库使用操作系统文件锁限制唯一 owner。恢复排队任务后需显式 `resume_queue()`；不具备原生恢复能力的旧 session 返回 `SESSION_RESUME_UNAVAILABLE`。角色来源有效性默认由 `AgentService._bound_origin_valid` 校验，并已接入聊天生命周期、委托投递 inbox 与舞台任务卡片。

取消期间已有宿主写操作正常收尾时保留真实 effect；无法在期限内核对时进入 `interrupted`，保留 `unknown`。未收尾的宿主回调继续占用执行槽，`close()` 超时会返回 `SESSION_BUSY` 并保留数据库 ownership，避免另一个实例重放写操作。

### 12.3 应用生命周期与助手入口

`ApplicationServices` 提供 AppRuntime 与 BridgeState 的服务生命周期接口。bridge 持有唯一 AgentRuntime，在后台准备 Pi；准备错误保留历史查询。角色进程不另建服务，只通过宿主签发的委托凭据调用 bridge 的 `/api/agent/delegations`，见 §5 与 §9.2。

`frontend_bridge_core/routes/agent_routes.py` 投影身份绑定的公共用例，Agent 读取同样要求 bridge token。React 的助手抽屉（从手机设置页打开，宽屏由快速对话小窗代替）按 session 展示 tab，支持新建、流式事件重放、停止和输入。关闭抽屉不停止任务；Tauri、bridge 退出和运行期 shutdown 负责服务收尾。详细契约与现阶段范围见 [应用接入说明](AGENT_APP_INTEGRATION_zh-CN.md)。

### 12.4 执行 profile、升级接力与共享权限策略

- **profile**：`quick`（模型槽 `agent_quick`）只开 read/grep/find/ls/edit，12 次工具调用或 120 秒，只能改一个绑定文件，用完或需要第二个文件即升级；`deep`（模型槽 `agent_main`）开全部原生工具，80 次或 30 分钟后询问用户是否再给一轮；`basic`（助手抽屉）使用主聊天模型、不设预算，同样经过闸门。两个槽未配置时回退到主聊天模型。`application/agent/execution/dispatch_task.py` 按 `effort` light/heavy 选 quick/deep，供角色委托调用。
- **共享策略**：`core/agent/permissions/permission_policy.py` 为纯函数；范围 = 任务 workspace + `system_config.agent_authorized_dirs`（默认空）。所有路径先 realpath 再比较；搜索目录扫描指向范围外的链接；无法解析即拒绝，不存在"查不了就放行"。范围外读取、覆盖已有文件、删除/移动/执行都需要确认，由谁确认看权限等级；写确认绑定文件版本，用户决定期间文件变化会重新询问。
- **权限等级**：`system_config.agent_approval_level`，每一步现读，改了从下一步起生效（`application/agent/apply_approval_level.py`）。三档都不为读取询问；保存密钥的文件在哪一档都不读，解析不了的路径在哪一档都拒绝。命令行先按 shell 的读法展开变量、通配符、花括号和引号再比对（`core/agent/command_words.py`）；展不开、但文件名就是密钥文件的（如 `$X/.env`）也拒绝。命令里再开一层 shell（`bash -c`、`eval` 等）时，引号里的通配符同样展开再比对。
  - `manual`（手动，默认）：只能读。新建或修改文件、运行会改动东西的命令、有副作用的宿主工具都问用户；同一个任务里同一个文件问一次。
  - `auto`（自动）：宿主规则认得的安全步骤直接做（在授权文件夹里新建文件和局部修改、查看类命令、逐个点名文件的 `git add`、转交任务；`git add .`、`-A`、整个文件夹、名字会被 Git 当成匹配模式的文件（以 `:` 开头，或含 `*`、`?`、`[`），以及查看暂存区内容的 `git diff --cached`、`git status -v`，直接比较两个文件夹的 `git diff`（含 `--no-index`）不算）；其余每一步交给「权限判断」的模型（路由功能 `permission_check`，默认「快」档，`application/agent/judge_permission.py`）。它只能回答放行或询问；没有模型、请求失败、超时（15 秒）或答非所问，都改为问用户。发给它的只有任务原文、用户原话和这一步的内容，三者里的密钥都会先遮住。会运行项目自己代码的命令（脚本、测试、构建，以及会触发钩子的 `git commit`）名字说明不了内容，也交给它；`package.json` 里的脚本连同正文一起给它看。
  - `full`（完全访问权限）：什么都不问。打开前必须接受警告，接口要求 `confirmed: true`。
  - 会改动等级本身的步骤（`system_config.yaml` 等）不交给模型，「自动」下一律问用户；保存整页设置也不会改动等级。
- **写前记录与核对**：每次原生写入在执行前把目标、原内容版本与预期结果写入 `records`；结束、崩溃或接力时按文件实际内容判定 applied / not_applied / unknown。
- **升级接力**：只升级一次、不降级。父任务先停止 worker 并确认 worker 与 Pi 进程均已退出（否则 `HANDOFF_BLOCKED`），核对未决写入，再以实际文件差异生成 checkpoint，创建带 `parentTaskId`/`rootTaskId` 的 deep 子任务，父任务以 `ESCALATED` 结束并记录 `escalatedTo`。存在 unknown 时子任务暂停，等用户检查后再继续。
- **工具效果**：`core/agent/permissions/tool_effects.py` 把每次调用归为只读、只改陪伴自己的状态、写入、外发、可能收费或未知。前两类直接运行，其余按权限等级处理；没有注解的 MCP 工具按未知处理。内置与插件工具的效果写在各自的 `@tool(..., effects=...)` 上（类型在 `sdk/tool_effects.py`；内置工具漏写按未知处理，插件未写按 `risk` 推算且 `medium`/`high` 不会因声明降级）；助手的应用操作声明在 `host_tool_effects.py`，与角色聊天共用同一套分类。
- **角色聊天**：写/删/移/复制/建目录/解压/打开类文件工具移入隐藏组 `file_manage`，不再注册给角色聊天；只读文件工具经宿主端口 `check_tool_permission` 走同一策略和同一权限等级，需要用户决定时复用现有工具确认弹窗。

### 12.5 本机编程智能体作为执行器

- **选择**：`request_agent` 点名的执行器优先。新任务没点名时采用用户设置的首选执行器，首选为 `auto` 时由宿主 `ExecutorRegistry.choose` 结合任务内容、工程上下文、所需能力、套餐和余量选择。依赖应用工具或逐步原生工具检查的自动任务只交给 Pi。续接复用原会话的执行器及模型绑定。
- **名单**：执行器名在 `sdk.agent` 中是开放标识。已接入的程序只登记在 `core/agent/external_agents.py`：`PROGRAMS` 是全部程序，`EXTERNAL_AGENTS` 是其中有权限闸门、可以接任务的。派单时点名其他名字会以 `CAPABILITY_UNSUPPORTED`、`reason=executor_unknown` 拒绝，不会改派。已排队的任务若绑定到不再接入的执行器，恢复队列后以同一原因失败，不挡住其他任务。首选设置文件里不认识的执行器读取时忽略（首选退回 `auto`），其余选择保留，保存设置时仍拒绝未知名字。
- **候选**：`ExecutorDiscovery` 在后台查询本机工具，常规刷新间隔为 5 分钟。自动派单只采用 15 分钟内的外部清单，跳过已禁用、不可用、登录失效或不支持所选模型与思考强度的候选。DSH 按工具提供的模型判断。宿主在提交和启动时检查安装，外部 worker 只接收当次执行器绑定和相应策略。
- **额度**：`core/agent/route_executor.py` 取未重置的共享窗口与当前模型适用窗口的最小余量。没有适用窗口时再看余额，未知余量不加分。工具自行选模型且无法确定默认模型时，保守采用仍有效的窗口。
- **执行反馈**：只有适配器明确标为 `LIMIT_EXCEEDED` 且 `reason=provider_quota` 的任务错误，才让自动派单在接下来的 5 分钟跳过该安装和模型（Pi 按凭据槽和模型区分）。标记仅存在当前运行实例中，同一绑定执行成功会提前解除。仍有效的额度窗口独立生效。登录问题、单任务预算和普通回复不触发此标记。已失败的任务不会自动重放。
- **接入**：`ai/agent/backends/external/router.py` 根据绑定选择适配器（`_ADAPTERS` 登记各执行器的适配器，用到时才导入），会话仍放在 `<state_ref>/<session_id>`，`binding.json` 记住执行器和它自己的对话 id。
  - Claude Code：`claude -p` 的 stream-json 控制协议，PreToolUse 钩子把每次工具调用交给宿主。
  - Antigravity、Cursor、DSH 使用 Agent Client Protocol。Cursor 和 DSH 复用 `acp.py` 与 `acp_tools.py`，Antigravity 单独处理会话和工具请求：
    - Antigravity：`agy acp`，`session/request_permission` 与 `fs/*` 读写经宿主核准。
    - Cursor：`cursor-agent acp`，用它已有的登录。它改文件前不经 ACP 询问，所以每次任务用一个临时的 Cursor 数据目录（用完删除），其中的 `preToolUse` 钩子（`cursor_hook.py`）在每一步之前经本机端口问 `cursor_gate.py`；钩子跑不起来时 Cursor 什么都不做，发现有没问过的改动就结束任务。后续任务用 `session/load` 接着同一段对话。
    - DSH：`dsh --profile acp --patch assets/agent/dsh/overlay.yml`，这层配置只对本次任务生效，让每次工具调用都来询问；没有 API key 时用已登录账号的模型。
  - Codex：`codex app-server`，命令与文件修改的核准请求经宿主核准。
- **同一道闸门**：启动时照常加载各家自己配好的设置、MCP、插件和技能。读写文件与运行命令先换成 Pi 的工具名与参数（read/grep/find/ls/edit/write/bash/powershell，删除和移动当作命令），再走 `check_native_tool` 的权限等级、选项框确认、密钥文件拒读与写前记录；其余工具（MCP、网页、技能等）按各家自己的设置；各家设置要求确认的步骤转成 `external_step` 检查（`application/agent/confirm_external_step.py`），同样由权限等级决定：完全访问直接放行，自动交给「权限判断」，手动在选项框里问用户。各家要用户选择或回答的问题（Claude Code 的 AskUserQuestion、Codex 的 requestUserInput 与 MCP 表单、Antigravity 的 elicitation 表单和带命名选项的权限请求、Cursor 的 ask_question）直接用选项框问用户，不经权限等级：单选给按钮，需要输入给文本框，多选把编号选项写进问题里由用户回编号。各自的待办清单映射到工作计划（`shinsekai.plan`）。策略文本 `assets/agent/policy-external.md` 追加到各家的系统提示；Cursor 和 DSH 没有这个入口，放在每次任务正文之前。
- **套餐和用量**（界面上叫「任务助手」）：`core/agent/subscriptions/` 用各家自己的只读命令查登录、套餐、额度和余额；登录和登出也是各家自己的命令，登录在电脑上另开一个窗口，宿主不经手账号和密码。`application/agent/query_subscriptions.py` 记住上次的结果（5 分钟内不重查），查询都在后台，界面随时读得到。前端由 `frontend/src/modules/subscription-usage/` 显示：设置页一家一张卡片，会话里的助手工作窗口只显示最紧的那项额度。登录、登出按钮只在电脑上出现。`tools/subscription_viewer/` 把同一套东西做成独立窗口。
- **限制**：用各自账号的登录与额度；不提供新世界的宿主工具；手机上不可用；Codex 不为它认定的只读命令请求核准，Antigravity 自己读文件、按它自己的设置改文件时也不来询问，这些操作不经过宿主核准。

## 13. 参考

- [Pi CLI Integration](https://pi.dev/docs/latest/cli-integration)：独立进程 RPC 的首个后端参考；实现时锁定具体发行版本。
- [Pi SDK](https://pi.dev/docs/latest/sdk)：SDK 型后端同样可以封装为独立 worker。
- [Pi Extensions](https://pi.dev/docs/latest/extensions) 与 [Skills](https://pi.dev/docs/latest/skills)：首个 adapter 的工具及资源接入方式。
- [Shinsekai 项目结构](../PROJECT_STRUCTURE.md)、[插件开发指南](../plugins/PLUGIN_DEVELOPER_GUIDE.md)：宿主依赖与业务扩展约束。
