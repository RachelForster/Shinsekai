# Pi Adapter 接入

> **状态**：生效（已拆分为 `ai/agent/backends/{pi,pi_command,pi_events,pi_rpc,pi_ui_requests}.py` 与 `pi_host_tools.ts`，支持 `agent_main`/`agent_quick` 特性模型槽位与原生工具权限闸门）

本文说明通用 Agent 的 Pi backend。宿主仍使用 `AgentClient` / `AgentService`，Pi 类型和原生 RPC 命令止于 worker 内的 adapter。应用生命周期、HTTP、助手 UI、浏览器插件工具、角色语音准备（`characters.voice.prepare`）与角色委托均已接入，见 [应用接入说明](AGENT_APP_INTEGRATION_zh-CN.md) 与 [系统设计](AGENT_SYSTEM_DESIGN_zh-CN.md)。

## 运行

先在现有 API 设置中选择 LLM 提供商，配置模型、基础地址和 API Key，然后在项目 Python 环境运行：

```powershell
python -m application.agent --backend pi --task "介绍你可以如何协助排查问题"
```

首次使用会下载官方 Pi v1.0.4，显示安装进度，按固定 SHA-256 清单验证后安装。已验证的运行包会复用；无需单独安装 Node 或 Bun。也可以用 `--pi-binary <path>` 指定已安装的同版本官方 binary，worker 会核对版本。

每次 CLI 调用创建一个新 session。应用客户端可保留 `session_id`，向同一 session 继续提交任务。桌面助手和 Pi CLI 的新会话均提供四个随应用发布的 skills，由 Pi 的模型按需选择和读取，见 [技能说明](AGENT_SKILLS_zh-CN.md)。两者均开启原生文件、搜索及 shell 工具；CLI 不自动注册应用 HTTP 工具，桌面 `AgentRuntime` 另外注入 [HTTP 工具](AGENT_BRIDGE_HTTP_TOOLS_zh-CN.md)。

## 复用现有模块

- `core.downloads.download_archive` 从已有 TTS 下载器提取，保留进度、取消、`.part` 临时文件、校验和成功后替换逻辑。原 TTS 入口继续引用同一实现。
- `PiRuntimeManager` 使用现有 `filelock` 依赖串行安装，缓存官方 archive，检查安装文件，安全解压到临时目录，再切换到完整版本目录。失败和取消保留此前安装。
- `prepare_pi_agent()` 与 `resolve_profile_models()` 读取主模型与特性路由槽位（`basic` → 主模型、`deep` → `agent_main`、`quick` → `agent_quick`，未单独配置时回退主模型），复用提供商 URL 默认值和 Claude URL 标准化，并按槽位通过独立环境变量 `SHINSEKAI_PI_API_KEY[_N]` 传递凭据。
- ChatGPT、Deepseek、豆包、通义千问、硅基流动、智谱、ModelScope、Moonshot、OpenRouter、Groq 与 Ollama 使用 OpenAI compatible API（非官方 OpenAI 端点显式标记 `supportsStore: False`）；Gemini 映射原生 `google-generative-ai`（默认输出上限 32768）；Claude 使用 Anthropic messages API。Ollama 可以无 Key；其他提供商复用已保存的 Key。未映射的插件提供商返回能力错误。

没有新增另一份模型或凭据配置。当前 Pi 使用 API 设置中选中的模型。模型、地址等连接信息形成稳定 `model_ref`，session 固定该引用；配置变更后应重新装配 service。API Key 可以轮换，下一次 worker 启动会重新读取。

DeepSeek 复用 `llm_extra_configs.Deepseek` 的 `thinking_enabled` 与 `reasoning_effort`：关闭时实际发送 `thinking.type=disabled`，开启时映射为 Pi 的 `high` 或 `xhigh`（DeepSeek 的 `max`）。`reasoning` 在 Pi 模型中表示支持思考，不能用 `false` 代替关闭开关，否则不会发送禁用参数，服务端可能按默认开启思考。开关与强度进入会话模型指纹，旧会话不自动迁移；更新运行版本或更改这些参数后创建新会话。

单次输出上限优先读取当前提供商扩展配置中的正整数 `max_completion_tokens`，其次为 `max_tokens`，且不得超过配置的上下文窗口。未配置时 DeepSeek 使用 `min(16384, contextWindow/4)`，其他提供商维持 `min(4096, contextWindow/4)`。输出限制同时影响思考和最终回答，不能把单次输出上限当成上下文窗口或整项任务的累计 token 预算。

## 应用装配

```python
from config.config_manager import ConfigManager
from application.agent.management import AgentService
from application.agent.pi_configuration import prepare_pi_agent

setup = prepare_pi_agent(ConfigManager())
service = AgentService(
    "data/agent/agent.sqlite",
    backend=setup.backend,
    worker_environment=setup.worker_environment,
    # 可注入已有的 AgentProfile 和 AgentHostTool 注册项。
)
service.start()
# AgentSessionRequest 的 backend_id="pi", model_ref=setup.model_ref。
# 在应用退出时调用 service.close()。
```

运行包存放在 `data/agent/runtimes/pi/`；Pi 配置、资源快照和原生 session 存放在 `data/agent/pi-sessions/<session_id>/`。这是应用私有目录，Pi 不读取用户已有 `.pi` 配置、项目 context、MCP 或自动发现的扩展。桌面 bridge 使用现有 Python runtime 启动独立 worker，并负责应用退出时的清理。

API Key 经宿主到 worker 的私有环境传入。公共 DTO、任务数据库、启动参数和 `models.json` 不包含 Key；`models.json` 仅包含环境变量引用。宿主后台启动隐藏 worker，已有进程树管理覆盖它启动的 Pi 子进程。

## 工具、输入与事件

宿主工具仍通过 `AgentHostTool.from_models()` 和 profile 注册。随应用提供的 `ai/agent/backends/pi_host_tools.ts` 将工具转换为 Pi 工具，使用合法且稳定的原生名称；回调恢复公共工具名并保留 Pi call ID。

这个 extension 是 Pi Adapter 的实现代码，与 `pi.py`、`pi_command.py`、`pi_events.py`、`pi_rpc.py`、`pi_ui_requests.py` 放在一起。通用系统策略位于 `assets/agent/system-policy.md`，档位附加策略位于 `assets/agent/policy-quick.md` 与 `assets/agent/policy-deep.md`，skills 与参考文档归入 `assets/agent/`。桌面资源准备脚本同时包含 `ai/` 和 `assets/`；adapter 通过 `resource_path()` 定位 extension 文件，再交给 Pi 的 `--extension` 加载。

extension 按当前任务的 `AgentTaskExecution.native_tools` 裁剪启用的 Pi 原生工具（`quick` 档位仅开放 `read`、`grep`、`find`、`ls`、`edit`；`deep` 与 `basic` 开放全部 8 个原生工具含 `write`、`bash`、`powershell`），并加入当前 profile 的宿主工具；启动握手核对实际活动列表及闸门状态（`gate`）。文件与命令的默认工作目录为 `pi-sessions/<session_id>/workspace/`。MCP 与自动发现的第三方扩展保持关闭。

宿主工具通过仅监听 loopback、每次任务生成随机 token 的私有通道调用 adapter，再由 `AgentHostPort` 请求宿主执行，继续执行输入校验、授权、预算、幂等与写操作记录。Pi 原生工具在 Pi 进程执行，但每次执行前先由 extension 的 `tool_call` hook 询问宿主：宿主按共享权限策略放行、请用户确认或拒绝，并把参数改写为已检查的真实路径；宿主不可用时一律拦下。workspace 是工作目录，不是沙箱，获准的命令仍拥有当前用户的权限。原生工具结果保存在 Pi 历史中，不经过 HTTP 响应脱敏；调用计入宿主 `maxToolCalls`，写操作形成公共 `effects`。取消和退出仍回收 worker、Pi 及其进程树。

Pi RPC 的 `prompt` 响应只代表受理，`agent_end` 也不是整个运行的完成。adapter 持续消费 LF 分帧的 JSONL，直到 `agent_settled` 才生成终态；将文本和 provider 报告的 token 数转换为公共事件。取消先清空排队消息、请求 abort，再确认子进程退出；未确认结束的运行不能报告成功。

`stopReason=length` 表示单次输出被截断，是合法的 Pi 结束原因。此时返回 `failed` / `LIMIT_EXCEEDED`，保留已返回的正文和用量，在结果的 `data.stopReason` 记录 `length`，并显示输出上限提示；不再误报 `PROTOCOL_MISMATCH`。只有思考内容而没有正文时同样按截断处理：已收到的思考照常作为 `thinking.delta` 传出，但不写进结果。已完成的工具操作不自动重放，用户可在核对当前进度后继续任务。

Adapter 声明 `activityReporting`，将启动、模型处理、回复生成、自动重试、上下文整理，以及 Pi 原生 `tool_execution_start` / `tool_execution_end` 转成 `activity.updated`。事件形状依据 [Pi v1.0.4 JSON 事件规范](https://github.com/earendil-works/pi/blob/v1.0.4/packages/coding-agent/docs/json.md)。同一活动的开始与结束使用同一个、带 attempt 前缀的 ID。只传递原生工具名、路径或命令摘要、状态；目标最多 512 字符并脱敏，不传递文件正文、命令输出或写入内容。

这类事件仅表示执行进度，不替代宿主授权、`tool.started` / `tool.completed` 或写操作 `effects`。Adapter 只转换八个 Pi 内置工具的执行事件；宿主 extension 的工具仍由 AgentService 记录，避免重复。桌面 UI 使用公共活动类型，无需理解 Pi 事件或 RPC 字段。

模型返回的思考文本（Gemini 返回的是摘要）作为 `thinking.delta` 传出，`messageId` 指向所属消息。adapter 攒到约 80 个字符才发一段，不从单词中间切开，也不把“password:”这类开头和它后面的内容分成两段；每段发出前先替换运行凭据和常见的凭据文本。Gemini 只有在请求中要求时才返回思考摘要，所以 extension 在 `before_provider_request` 中给支持思考的 Gemini 模型加上 `includeThoughts: true`；思考强度不设置，仍用模型的默认值。其他模型的请求不变。

步骤清单是桌面 `AgentRuntime` 注册的宿主工具 `shinsekai.plan`。模型每次提交完整清单，清单随 `tool.started` 记录，界面显示最近一次提交的内容。它不执行任何操作，也不计入 `maxToolCalls`。会话的工具名单在创建时固定，所以只有加入该工具之后新建的会话才能使用，旧会话没有步骤清单。

Pi input、select、confirm 和 editor 请求映射为公共用户输入。外部资源和 artifact 引用需要宿主先物化为文本；未物化引用返回能力错误。当前不声明 token 硬上限或结构化结果能力。

Pi 原生 session 可在下一个任务或 worker 重启后恢复。缺失历史或不匹配的绑定返回明确错误；公共层不会接收原生 session 文件。应用崩溃后的排队任务仍需显式恢复。

## 验证

常规测试包含安装与损坏修复、取消、共享下载器回归、配置映射、凭据轮换、协议异常、流式事件、工具 ID、输入和稳定终态。另有使用官方 binary 与本地模型测试服务的验证，默认不会从网络下载或调用用户的模型：

```powershell
$env:SHINSEKAI_TEST_PI_BINARY = "<已验证的官方 pi.exe 路径>"
python -m pytest test/unit/application/agent/test_pi_binary.py -q
```

官方参考：[v1.0.4 与 SHA256SUMS](https://github.com/earendil-works/pi/releases/tag/v1.0.4)、[RPC](https://github.com/earendil-works/pi/blob/v1.0.4/packages/coding-agent/docs/rpc.md)、[模型配置](https://github.com/earendil-works/pi/blob/v1.0.4/packages/coding-agent/docs/models.md)、[扩展](https://github.com/earendil-works/pi/blob/v1.0.4/packages/coding-agent/docs/extensions.md)。
