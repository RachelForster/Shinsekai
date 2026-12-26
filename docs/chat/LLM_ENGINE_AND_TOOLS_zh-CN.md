# LLM 对话引擎、可插拔格式、工具与用量计量设计

> **状态**：生效（现行设计基准）
> **对应源码目录**：`ai/llm/`（含 `adapters/`、`formats/`、`template/`）、`ai/tools/`、`sdk/adapters/{llm,llm_response,dialog_format,usage}.py`、`sdk/{tool_protocol,tool_effects,tool_registry}.py`、`core/messaging/{dialog_output,stream_parser}.py`、`core/messaging/formats/registry.py`、`application/mcp.py`、`core/usage/`、`core/storage/stores/usage_store.py`、`application/usage/`
> **单一事实源（SSOT）**：
> - LLM Provider 规格与默认端点/模型：`config/specs/llm.py`
> - 跨厂商响应解码契约：`sdk/adapters/llm_response.py`
> - 可插拔输出格式契约与注册表：`sdk/adapters/dialog_format.py`、`core/messaging/formats/registry.py`
> - 工具副作用声明与注册：`sdk/tool_effects.py`、`sdk/tool_registry.py`
> - 用量计量与计价管线：`sdk/adapters/usage.py`、`core/usage/pricing.py`
> **关联架构守卫测试**：
> - `test/unit/architecture/test_llm_boundaries.py`
> - `test/unit/architecture/test_import_boundaries.py`
> - `test/unit/architecture/test_chat_runtime_boundaries.py`
> - `test/unit/ai/test_tool_effect_declarations.py`
> - `test/unit/ai/llm/`、`test/unit/ai/tools/`

---

## 1. 核心职责与非目标（Non-goals）

### 核心职责

1. **厂商无关的对话编排引擎（`ai/llm/`）**：将多轮流式对话、工具调用闭环、历史管理、上下文自动压缩、格式异常修复与无副作用预取解耦为 4 个独立协作模块（`ConversationHistory`、`ToolSession`、`RequestRunner`、`ChatLoop`），由薄门面 `LLMManager` 统一暴露。
2. **可插拔对白输出协议（`ai/llm/formats/`）**：通过统一 `DialogOutputFormat` 与 `DialogStreamParser` 契约同时支持 `xml_v1`、`renpy_v1`、`json_v1` 及第三方插件格式，实现流式增量解析、历史跨格式透明归一化与针对性修复。
3. **薄包装工具生态与 MCP 合并（`ai/tools/` + `application/mcp.py`）**：将内置工具、插件工具与 MCP 外部工具统一汇聚到 `ToolManager` / `ToolExecutor`，经统一副作用声明（`DeclaredEffects`）与权限策略（`check_chat_tool_permission`）受控执行。
4. **全链路透明用量计量（`usage_metering.py` -> `core/usage/` -> `application/usage/`）**：在适配器工厂层无侵入包裹 `LLMAdapter`，基于 `ContextVar` 区分业务特性槽位，落盘至 `shinsekai.db` 并支持多级计价、汇率换算与实时余额查询。

### 非目标（Non-goals）

- **对话核心策略绝不耦合具体 Provider 或 `ConfigManager`**：`ai/llm/{llm_manager,chat_loop,request_runner,tool_session,conversation_history}.py` 严禁引用 `OpenAIAdapter`/`DeepSeekAdapter`/`ClaudeAdapter`/`GeminiAdapter`/`ConfigManager`（由 `test_llm_boundaries.py` 强制检查）。
- **`sdk/adapters/llm_response.py` 绝不导入供应商 SDK**：保持零 `openai`/`anthropic`/`google.genai` 依赖。
- **`ai/tools/` 绝不直接导入 `application/` 或实现底层文件/压缩业务**：通过 `sdk/host/llm_runtime.py`、存储端口注入或委派 `core/` 实现。
- **用量计量绝不阻塞或抛错打断对话主链路**：`report_usage()` 捕获全部异常，保证请求路径静默容错。

---

## 2. 对话引擎架构与请求闭环（`ai/llm/`）

```mermaid
flowchart TD
    Facade["LLMManager (llm_manager.py 薄门面)"]
    Hist["ConversationHistory\n(HistoryFileJournal + FoldedReplies + CompactManager)"]
    Tools["ToolSession\n(分组激活 / 冷却 / 权限确认 / 首轮限额)"]
    Req["RequestRunner\n(BEFORE_CHAT / 跨格式归一化 / Token 估算 / 孤立工具对单次自愈)"]
    Loop["ChatLoop\n(流式/同步自动降级 / 工具闭环 / 沉默判定 / dialog_repair)"]
    Adapter["LLMAdapter (经 meter_llm_adapter 包装)\nOpenAIAdapter / DeepSeekAdapter / ClaudeAdapter / 插件"]
    Fmt["DialogOutputFormat\nxml_v1 / renpy_v1 / json_v1 / 插件"]

    Facade --> Hist
    Facade --> Tools
    Facade --> Req
    Facade --> Loop
    Loop --> Req --> Adapter
    Loop --> Tools
    Loop --> Fmt
    Loop --> Hist
```

### 2.1 五大核心协作模块与窄端口（`ai/llm/ports.py`）

`ai/llm/ports.py` 定义 5 个结构化协议（`ToolCatalog`、`ToolRunner`、`ChatHost`、`MessageJournal`、`HistoryCompactor`），隔离引擎与宿主实现：

| 模块 | 职责与关键机制 |
| --- | --- |
| `llm_manager.py`（`LLMManager`） | 薄门面；管理重入深度 `_chat_depth`、自动附加 `[本地时间 ...]` 前缀（`CHUNK_FEED_SOURCE` 跳过）、动态切换 `output_format`、`cancel_current_chat()`，并在流式生成器退出时确定性调用 `ToolSession.finish_turn()`。 |
| `chat_loop.py`（`ChatLoop`） | 提供 `sync()` 与 `stream()`；当存在活跃工具且适配器 `supports_streaming_tools=False`（如 Gemini）时自动降级到 `sync()`；对非默认输出格式显式传 `response_format={"type": "text"}` 防止 OpenAI 兼容端点误用 JSON 模式；循环执行工具调用、检查允许沉默输出（`is_silent_dialog_output`）、调用 `repair_dialog_output()` 修复畸形输出，并写入带 `CHAT_OUTPUT_FORMAT` 与推理元数据（如 DeepSeek `reasoning_content`）的助手回合。 |
| `request_runner.py`（`RequestRunner`） | 基于 `said_message_view()` 构造 `BeforeChatContext` 并派发 `PluginHookEvent.BEFORE_CHAT`；调用 `normalize_messages_for_output_format()` 在不修改持久化历史的前提下将旧格式回合转换为当前目标格式；估算上下文 Token 并通知 UI；在 `with usage_feature("chat", override=False):` 内发起请求；若命中 `HTTP_REASON_UNPAIRED_TOOL_MESSAGES`，自动经 `message_sanitizer.py` 清洗孤立工具对并重试一次。 |
| `tool_session.py`（`ToolSession`） | 管理默认与按需激活工具组（LRU 上限，始终保留 `"default"`）；调用 `search_tools` 时自动激活匹配组；单次调用依次经过 6 道门禁：`tools_enabled` → 首轮限额（`FIRST_USER_TURN_TOOL_CALL_LIMIT = 1`）→ 同回合重复失败短路 → 组冷却检查 → 权限裁决（拦截未激活隐藏组、经 `check_chat_tool_permission` 判 `allow`/`confirm`/`deny` 并弹窗确认）→ `ToolExecutor.execute()`。 |
| `conversation_history.py` & `compact_manager.py` | `ConversationHistory` 截断超长工具结果、通过 `HistoryFileJournal` 写入 `ConversationSessionPort`、派发 `MESSAGE_ADDED`、追踪压缩折叠后尚未结算的回复（`FoldedReplies`）并支持 `settle_pending_reply()` 回放结算写回。<br>`CompactManager` 用 `tiktoken`（移动端退回 `len(text) / 1.5`）计 Token（剔除 `local_image` base64）；超过 `max_tokens * compact_threshold` 时保持工具调用/结果原子切片，触发 `BEFORE_COMPACT` 收集行为扩展指令，在 `usage_feature("compact")` 下以 `COMPACT_PROMPT_SPEC` 总结，二分裁剪至目标预算并写入非破坏性 `CompactCheckpoint`。 |
| `dialog_repair.py` & `speculative_dialog.py` | `repair_dialog_output()` 最多执行 2 轮无工具非流式修复（绝不污染持久化历史）；`run_speculative_dialog_generation()` 为 `SessionBehavior` / Novel Theater 提供纯净、无副作用、支持 `threading.Event` 取消的单轮预取生成。 |

### 2.2 内置 LLM 适配器与注册表（`ai/llm/registry.py` & `adapters/`）

- `ai/llm/registry.py` 基于 `core/adapters/registry.py:AdapterRegistry` 与 `@builtin_adapter` 自动发现 3 个核心适配器类并注册全部 13 个内置 Provider：
  - `OpenAIAdapter`（`adapters/openai.py`）：覆盖 `ChatGPT`、`Gemini`（关闭流式工具与频率/存在惩罚）、`豆包`、`通义千问`、`Ollama`、`硅基流动`、`智谱`、`ModelScope`、`Moonshot`、`OpenRouter`、`Groq`；内置 `stream_options.include_usage` 自动降级、`service_tier.py` Flex 服务层退避重试（900s 超时与可选标准层回退）及 Gemini `thought_signature` 保留（`OpenAIResponseCodec`）。
  - `DeepSeekAdapter`（`adapters/deepseek.py`）：支持 `thinking_enabled` / `reasoning_effort`、思考模式自动剥离禁用采样参数并保留 `reasoning_content`。
  - `ClaudeAdapter`（`adapters/claude.py`）：使用 `AnthropicResponseCodec`、原生视觉支持、URL 归一化与同角色连续消息合并。
- `create_llm_adapter()` 自动使用 `meter_llm_adapter()` 包装每个实例；`ai/llm/adapter_factory.py` 与 `llm_adapter.py` 仅作兼容门面。

---

## 3. 可插拔对白输出格式（`ai/llm/formats/`）

`sdk/adapters/dialog_format.py` 定义 `DialogOutputFormat` 与 `DialogStreamParser` 契约，`core/messaging/formats/registry.py` 持有全局格式注册表并由 `ai/llm/formats/registry.py` 懒加载内置格式：

| 格式 ID | 排序 | `api_response_format` | 流式解析器 | 特点与校验规则 |
| --- | --- | --- | --- | --- |
| `xml_v1` | `10` | `{"type": "text"}` | `XmlTagsStreamParser`（`formats/xml/parser.py`） | 增量白名单标签扫描（`<cot>`、`<scene>`、`<bgm>`、`<say>`/`<speak>`、`<narr>`、`<stat>`、`<choice>`、`<cg>`、`<leave>`），自动过滤 `<think>` 与包装标签，配合 `PendingOutfit` 处理独立换装提示。 |
| `renpy_v1` | `20` | `{"type": "text"}` | `RenpyDslStreamParser`（`formats/renpy/{parser,directives,lexer,errors}.py`） | 面向行的高可读 DSL（`scene`、`play music`、`show`、`hide`、`menu:`、带 `[k=v]` / `at <motion>` / `\| tr "..."` 对白），解析错误带本地化诊断（`RenpyParseError`），提示词基于 `PromptSpec` 模块化拼装。 |
| `json_v1` | `30` | `{"type": "json_object"}` | `LlmResponseStreamParser`（`core/messaging/stream_parser.py`） | 默认回退格式；按大括号深度从 `{"dialog": [...]}` 逐条吐出 `LLMDialogMessage`，经 `core/messaging/dialog_output.py` 严格校验必填字段与媒体约束。 |

- **插件扩展**：第三方插件通过 `register_dialog_format(DialogFormatContribution)` 原子接入（默认不允许覆盖内置格式）；`detect_dialog_format()` 按 `order` 顺序自动识别历史消息格式。

---

## 4. 工具体系、副作用声明与 MCP 集成

### 4.1 内置工具清单与零反向依赖机制（`ai/tools/`）

`ai/tools/` 全部 14 个模块严格遵守「薄包装 + 副作用声明」原则（由 `test_tool_effect_declarations.py` 强制校验）：

| 分组 | 工具模块与函数 | 跨层解耦机制 |
| --- | --- | --- |
| `default` | `tool_search.py`（`search_tools`、`list_tool_groups`）、`chat_ui_tools.py`（`set_user_display_name`、`set_do_not_disturb`）、`reminder_tools.py`（`manage_reminders`）、动态注册的 `agent_tools.py`（`request_agent`、`cancel_agent_task`、`answer_agent_question`）与 `drawing_tools.py`（`draw_picture`，聊天能出图时才有） | 经 `sdk/host/llm_runtime.py:get_llm_host_runtime()` 调用 `application/runtime/context.py` 注入实现；委托工具由 `AgentDelegationSessionCapability` 注入 `AgentRequester`，画图工具由 `DrawingSessionCapability` 注入出图回调。 |
| `character` | `character_tools.py`（`get_character_info`、`get_available_character_name_list`） | 读取 `build_app_stores()` 绑定的 `CharacterCatalogPort`。 |
| `memory` | `memory_tools.py`（`memory_search`、`memory_remember`、`memory_forget`） | 懒导入 `ai/memory/`（移动端返回不可用）。 |
| `file` / `file_manage`（隐藏） | `file_tools.py`（5 个只读 + 8 个隐藏写操作） | 仅薄包装委派 `core/media/file_operations.py`；聊天侧 `check_chat_tool_permission` 显式拒绝 `file_manage`。 |
| `story`（隐藏） | `story_tools.py`（5 个提案工具） | 消费 `core/story/StoryProgram` 动态生成每回合合法 `enum`，拒绝直接执行。 |

- **执行与冷却（`ToolManager` & `ToolExecutor`）**：`ToolExecutor` 在 4 线程 `ThreadPoolExecutor` 中执行超时控制（默认 120s）；捕获 `sdk/tool_registry.py:ToolNotReady` 时返回 `{"status": "loading"}` 并启动组冷却（`memory=300s`、`vision=600s`），待模型就绪后经 `notify_tool_ready()` 立即解除冷却。
- **隐藏组隔离**：`HIDDEN_TOOL_GROUPS = frozenset({"story", "file_manage"})` 不会暴露给默认工具定义或 `search_tools`，防止模型在普通聊天中误调。

### 4.2 MCP 集成边界（`application/mcp.py` & `ai/tools/mcp_*.py`）

- **配置与热重载**：`data/config/mcp.yaml` 由 `config/models/mcp_settings.py`（`McpConfig`）与 `config/mcp_config.py` 原子管理（同步纳入 `AppStores.mcp_settings`）；支持 `sse`、`stdio`、`streamable_http` 三种传输；`application/mcp.py` 负责校验、工具预览与「保存并应用」热重载。
- **单所有权异步线程**：`ai/tools/mcp_tool_setup.py` 运行独立守护线程 `mcp-asyncio` 及单所有权协程 `_mcp_owner_worker`，规避 `anyio.CancelScope` 跨任务退出崩溃。
- **合并入 LLM 会话与权限兜底**：启动装配通过 `PluginRuntimeBindings.register_mcp_tools` 将已启用 MCP 服务工具注册至 `ToolManager`（默认组 `"mcp"`，支持自定义 `name_prefix` 与 `group`），通过 `mcp_tool_effects()` 映射 MCP `annotations`（未标注只读的远端工具自动归为 `ToolEffects.unknown` → 高风险 → 触发用户确认弹窗）。

---

## 5. 全链路用量计量与费用核算

```mermaid
flowchart LR
    Adapter["create_llm_adapter()\n自动包裹 meter_llm_adapter()"]
    Ctx["sdk/adapters/usage.py\nusage_feature(ContextVar) + report_usage(UsageEvent)"]
    Store["core/storage/stores/usage_store.py\ndata/shinsekai.db: usage_events (400天留存)"]
    Price["core/usage/\npricing (reported -> user -> LiteLLM table -> none)\nprice_table / price_book / exchange_rates / balance"]
    App["application/usage/\nUsageService / summarize_usage / query_configured_balances"]

    Adapter --> Ctx --> Store --> Price --> App
```

1. **采集与流式兼容（`ai/llm/usage_metering.py`）**：`MeteredStream` 同时兼容 OpenAI 迭代器与 Anthropic 上下文管理器，自动剥离 `include_usage` 产生的空 `choices` 尾包，统一归并 OpenAI / DeepSeek / Moonshot / OpenRouter（含 `usage.cost`）与 Anthropic（将 `cache_read`/`cache_creation` 折算入总 `input_tokens`）的 Token 与 `service_tier` 字段。
   - 对话和识图调用 Gemini 官方 OpenAI 兼容接口时，若同一份用量数据包含完整的输入、输出和总数，按 [Google 的字段说明](https://discuss.ai.google.dev/t/gemini-3-6-flash-openai-compatible-token-limits-response-fields-and-auth-keys/183372/2) 将 `total_tokens - prompt_tokens - completion_tokens` 的正差额计入输出和思考量。缓存已包含在输入中，思考量已包含在计费输出中。第三方接口沿用各自返回的字段。
   - 单次请求优先采用上游回报的档位。上游未回报时，按本次成功发送的档位计价。Flex 重试后改用标准档只影响本次费用，流式响应延后读取也保留自己的档位。失败重试不生成额外用量记录。
2. **特性维度归因（`sdk/adapters/usage.py`）**：调用方通过 `with usage_feature("compact" | "proactive" | "memory" | ...):` 标记消耗来源；`RequestRunner` 以 `override=False` 兜底标记 `"chat"`，保证外层子系统标签不被覆盖。
3. **跨进程持久化与计价（`core/storage/stores/usage_store.py` & `core/usage/`）**：`build_app_stores()` 绑定 `bind_usage_sink(usage.record)` 写入共享 `shinsekai.db`（兼容聊天子进程与 Bridge 进程并行写入）。计价严格按优先级：**上游实报费用 (`reported`) → 用户自定义价目 (`UserPriceBook`) → 每日后台刷新的 LiteLLM 公开价目表 (`table`, 含阶梯价与 Flex 折扣) → 无价目 (`none`)**；支持 9 种展示货币换算与 6 线程并发实时余额查询（`query_configured_balances`，自动识别中转站走通用 `relay` 账单接口）。

---

## 6. 必须复用的既有抽象 & 常见反模式（Do / Don't）

### 必须复用（Do）

- **新增内置 LLM Provider**：仅修改 `config/specs/llm.py` + `python -m config.specs.sync`；若协议兼容 OpenAI，只需在 `OpenAIAdapter` 增加 `@builtin_adapter(...)` 装饰器即可自动获得流式、用量计量与 Flex 重试能力。
- **新增对话输出格式**：继承 `sdk/adapters/dialog_format.py:DialogOutputFormat` 并用 `@builtin_dialog_format`（或插件 `register_dialog_format`）注册。
- **新增 LLM 工具**：在 `ai/tools/` 使用 `@tool(..., effects=...)` 声明确定性 `ToolEffects` / `OperationEffects`，宿主交互走 `sdk/host/llm_runtime.py`。
- **新增后台 LLM 消耗场景**：用 `with usage_feature("<feature>"):` 包裹调用，使用 `create_llm_adapter()` 实例化以自动接入计量。
- **无副作用单轮预取**：复用 `ai/llm/speculative_dialog.py:run_speculative_dialog_generation()`。

### 常见反模式（Don't）

- **不要**在 `llm_manager.py` / `chat_loop.py` / `request_runner.py` / `tool_session.py` / `conversation_history.py` 中按厂商名分支或直接导入具体 Adapter / `ConfigManager`。
- **不要**绕过 `create_llm_adapter()` 直接 `OpenAI(...)` 发起调用（会丢失用量计量、代理/镜像、Flex 重试与错误分类）。
- **不要**在 `ai/tools/` 中新增未声明 `effects` 的 `@tool`，或直接导入 `application/` 模块。
- **不要**在 `MCPBridge` 外部线程直接 `await` / 关闭 `anyio` 会话，必须经 `run_mcp_coro_on_bridge_owner()` 调度。
- **不要**在修复或跨格式归一化时直接就地修改 `ConversationHistory` 中已持久化的消息字典。

---

## 7. 相关文档

- [聊天运行时与 DAG 工作流架构](CHAT_RUNTIME_AND_WORKFLOW_zh-CN.md)
- [统一提示词（Prompt）与全栈国际化（i18n）架构规范](../architecture/PROMPT_AND_I18N_ARCHITECTURE_PLAN_zh-CN.md)
- [配置模型、Provider 规格与适配器注册体系](../architecture/CONFIG_AND_PROVIDER_SPECS_zh-CN.md)
- [聊天舞台、互动能力与伴聊子系统](CHAT_STAGE_AND_COMPANION_DESIGN_zh-CN.md)
