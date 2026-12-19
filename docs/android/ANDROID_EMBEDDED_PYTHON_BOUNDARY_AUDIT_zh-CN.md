# 安卓内嵌 Python —— AI 核心边界审计（历史归档）

> **状态**：历史归档（前期边界评估；最终架构决策已落地并由 `test/unit/architecture/test_mobile_boundary.py` 永久锁定）
> **现行架构基准**：见 [`ANDROID_EMBEDDED_CHAT_RUNTIME_PLAN_zh-CN.md`](ANDROID_EMBEDDED_CHAT_RUNTIME_PLAN_zh-CN.md)
>
> [!NOTE]
> **落地后已修正的早期判断**：
> - `SqliteSessionStore`（`core/chat_history/sqlite_session_store.py`）与 `application/chat/runtime/*`、`capabilities/{memory,outfit}.py` **已在 Android 端完整复用**（位于 `MOBILE_CORE_FILES`），搭配 `NoopMemoryRepository` 避免 `numpy`，无需另写 IndexedDB 后端。
> - `ai/llm/compact_manager.py` 已改为在 `__init__` 内懒导入 `tiktoken` 并提供 `len(text) / 1.5` 回退。
> - `requirements-runtime-mobile-ai.txt` 已正式落地（10 个纯 Python 包，不含 `mcp` 与 `numpy`，配合 `scripts/build_android_wheels.py` 交叉编译 `pydantic-core` 与 `jiter` arm64 wheel），并在 `runtime_manifest.json` 注册 `mobile-ai` Profile。

> 原审计目标：在「不重写一遍 Python 逻辑」的前提下，划出可在安卓端内嵌的最小纯 Python
> 切片，覆盖 **LLM compact、消息存储、历史消息存储、`application/chat` 消息处理**，
> 并明确哪些依赖必须替换 / 砍掉（`tiktoken` 明确不要，`onnxruntime` / `torch` /
> 桌面 Qt 等不在范围内）。

## 1. 结论摘要

1. **这条链的"纯 Python 内核"是存在的**：模板渲染、prompt 组装、LLM 调用、消息
   序列化/归一化、compact（token 估算与摘要）、历史/会话存储的 **端口与纯内存实现**
   都只依赖 stdlib + `pydantic` + `requests` + 各 LLM SDK（`openai`/`anthropic`/
   `google-genai`）+ `mcp`。
2. **两个硬边界点必须处理**，否则会拖进 native 依赖：
   - `ConversationSessionPort.save_memory_repo` 把**记忆仓库（MemoryRepository）**
     焊进了会话存储，而 MemoryRepository 的两个实现（`core/vector_store/`）都
     `import numpy`。→ 需要把 memory repo 改成可注入 / no-op。
   - `core/chat_history/storage.py` 硬依赖 `sqlite_session_store.py` →
     `sqlite3` + `core/vector_store.sqlite_hybrid_store`（numpy）。→ 安卓端走
     `InMemorySessionStore` / 自建 IndexedDB-flat 后端，经
     `core/chat_history/ports.py` 的注册点注入。
3. **`tiktoken` 只出现在一处**（`ai/llm/compact_manager.py`），且已有字符级兜底
   （`len(text)/1.5`），安卓端直接去掉即可，不影响 compact 功能。
4. **`application/chat` 整体不可复用**（子进程 / Qt / clipboard / memory / perception），
   但其中**纯消息处理文件**（`dialog_formats`、`player_control`、`history/state.py`
   的消息序列化部分、`history/replay*`、`generate_chat_theme`）可复用。

---

## 2. 逐模块边界分类

图例：✅ 纯 Python 可复用 · ⚠️ 需注入/小改 · ❌ 必须砍或替换

### 2.1 `ai/llm` —— LLM 核心

| 模块 | 分类 | 关键依赖 | 说明 |
|---|---|---|---|
| `llm_manager.py` | ✅ | 见下 | 组装 ChatLoop / RequestRunner / CompactManager / ConversationHistory / ToolSession |
| `chat_loop.py` / `request_runner.py` / `conversation_history.py` | ✅ | `core/chat_history.*` `core/messaging.*` `sdk.adapters.*` | 纯 Python |
| `compact_manager.py` | ⚠️ | `import tiktoken`（第 6 行）+ `config.schema` + `ai.llm.template.session` | 见 §3：去掉 tiktoken、改 import 路径 |
| `message_journal.py` (`HistoryFileJournal`) | ⚠️ | `core.chat_history.storage` | 经 `ConversationSessionPort` 写消息，端口可注入 |
| `history_manager.py` / `message_sanitizer.py` / `dialog_repair.py` / `tool_session.py` / `ports.py` | ✅ | 纯 Python | 消息清洗/修复/工具会话 |
| `adapters/{openai,deepseek,claude,common}.py` | ✅ | `openai` / `anthropic` SDK（懒 import）、`ai.vision.message_content` | 需确认 `ai/vision/message_content` 不拖 numpy/PIL（见 §5） |
| `text_processor.py` | ✅ | `requests` | 纯 HTTP |
| `runtime_defaults.py` | ⚠️ | `ai.tools.tool_executor` `ai.tools.tool_manager` `sdk.host.llm_runtime` | 轻量；不 import 重工具模块（见 §4） |
| `registry.py` / `adapter_factory.py` / `llm_adapter.py` | ✅ | `core.adapters.*` `sdk.adapters.llm` | 适配器注册表，纯 Python |
| `formats/*`（json/xml/renpy/prompt_support） | ✅ | `core.messaging.*` `sdk.adapters.dialog_format` | 纯 Python |
| `template/**`（core/session/dialog/generation/integrations） | ✅ | `sdk.lang` `sdk.hooks` `sdk.adapters` + YAML catalog | 纯 Python；catalog 已同步 standalone |

### 2.2 `core/chat_history` —— 消息 / 历史存储

| 模块 | 分类 | 关键依赖 | 说明 |
|---|---|---|---|
| `identity.py` / `text.py` / `models.py` | ✅ | stdlib + `sdk.adapters.session` + `sdk.lang` | Turn/摘要/outfit 模型，纯 |
| `ports.py` | ✅ | `sdk.adapters.session` | **注入点**：`register_session_store_contribution` |
| `in_memory.py` (`InMemorySessionStore`) | ⚠️ | `core.vector_store.in_memory` → `numpy` | 逻辑纯，但构造器里 `InMemoryMemoryRepository()` 带 numpy |
| `storage.py` | ⚠️ | `sqlite_session_store.py` → `sqlite3` + `vector_store` | JSON/branch 部分纯；sqlite 日志 + 向量非纯 |
| `sqlite_session_store.py` | ❌ | `sqlite3` + `core.vector_store.sqlite_hybrid_store`（numpy） | 安卓端不用 |
| `behavior_state_store.py` / `behavior_state_models.py` | ❌ | `sqlite3` | 行为状态日志，安卓端不用 |

### 2.3 `core/messaging` / `core/adapters` / `sdk/adapters`

| 模块 | 分类 | 关键依赖 | 说明 |
|---|---|---|---|
| `core/messaging/*`（dialog_output / dialog_tokens / stage_effects / stat_payload / stream_parser / formats） | ✅ | stdlib + `sdk.messages` + `sdk.adapters.dialog_format` | 纯 |
| `core/adapters/*`（registry / discovery） | ✅ | stdlib + `config.adapter_extra_kwargs` | 纯 |
| `sdk/adapters/*`（llm / llm_response / session / memory / dialog_format / storage / vision / tts / asr / t2i / avatar） | ✅ | 纯 Protocol；`memory.py` 仅 `TYPE_CHECKING` 下 import numpy | 端口层纯 |
| `sdk/{lang,exception,hooks,logging,tool_registry,messages,chat_ui_theme,agent}` | ✅ | 纯 | 协议/异常/日志/工具注册 |
| `sdk/host/{file_io,path_utils,url_safety,llm_runtime}` | ✅ | 纯（`url_safety` 用 `requests`） | `process_platform.py` 用 subprocess，仅进程守护需要，不入此切片 |

### 2.4 `application/chat` / `application/characters`

| 模块 | 分类 | 说明 |
|---|---|---|
| `generate_chat_theme.py` | ✅ | 纯：JSON 提取/校验 + LLM 调用 |
| `dialog_formats.py` | ✅ | 纯：输出格式归一化 |
| `player_control.py` | ✅ | 纯：玩家名/自设解析 |
| `history/state.py` | ⚠️ | **消息序列化部分纯**（`serialize_chat_history_entries` / `canonical_user_turn_payload` / `extract_valid_dialog_from_messages` / `pop_last_assistant_turn` 等）；`ui_queue` / `clipboard` / `window` / `llm_manager` 部分是 legacy，安卓不用 |
| `history/replay.py` / `replay_store.py` | ✅ | 纯：消息摘要/序列化/回放索引 |
| `composition.py` / `start_chat.py` / `stop_chat.py` | ❌ | 子进程 / 进程生命周期，桌面专用 |
| `host/*`（commands / process_supervisor / history / events / diagnostics） | ❌ | subprocess / clipboard / Qt 呈现 |
| `runtime/*`（session / commands / launch_args / background_prompt） | ❌ | Qt 呈现 / 子进程 / argparse 桌面窗口 |
| `capabilities/*`（memory / perception / tts_style / background / relation / outfit / knowledge） | ❌ | mem0/onnxruntime、torch/transformers、TTS/背景等 native 能力 |
| `application/characters/generate_briefs.py` | ⚠️ | 生成核心纯；`ensure_character_briefs` 里的 `config.character_ops` / `application.characters.management` 是懒导入，仅持久化需要 |
| `application/characters/generate_character.py` | ⚠️ | 生成核心纯；持久化部分懒导入 |

---

## 3. `tiktoken` 移除方案

`ai/llm/compact_manager.py`：

```python
# 第 6 行（顶层）
import tiktoken

# 第 79-85 行（构造器内）
try:
    self.encoder = tiktoken.get_encoding("cl100k_base")
except:
    self.encoder = None
    logger.warning("tiktoken not available, using approximate token counting")
```

`count_text_tokens` 已有兜底：`self.encoder is None` 时 `return int(len(text) / 1.5)`。

**改动**：删除顶层 `import tiktoken`，把 `self.encoder = None` 设为唯一路径（或保留
桌面端 `try: import tiktoken` 的懒加载，安卓环境不装即可走兜底）。功能不丢，只影响
token 估算精度（字符近似 vs tiktoken 精确）。

---

## 4. LLM 管理器 → 工具的耦合（已确认轻量）

`llm_manager.py` → `runtime_defaults.py` → `ai/tools/tool_executor.py` +
`ai/tools/tool_manager.py`。`ai/tools/__init__.py` 为空，所以**不会**触发
`memory_tools`（→ `ai.memory` → mem0/onnxruntime）、`mcp_bridge`（→ `mcp`）等重模块。
`tool_executor`/`tool_manager` 仅依赖 `sdk.tool_registry` + `sdk.logging` +
`sdk.host.llm_runtime` + `sdk.agent`，全纯。**结论：此路径无需改动。**

---

## 5. `ai/vision/message_content`（已确认纯 Python）

三个 adapter（openai / deepseek / claude）都 import
`ai.vision.message_content.normalize_*`。已确认其 import 链为：

`ai.vision.message_content` → `core.chat_history.identity`（纯）+ `core.media.chat_attachments`
（纯 stdlib：mimetypes/os/shutil/uuid/pathlib），**不拖 numpy / Pillow / av**。

注意：`ai/vision/__init__.py` 只导出 `VisionAdapter`（`sdk.adapters.vision` 纯 Protocol），
重逻辑（`service.py` / `vision_manager.py` / `moondream_adapter.py`）不在 LLM adapter 路径上，
不会被动拉进切片。**结论：可直接进切片，无需改动。**

---

## 6. 最小移动依赖清单（该打哪几个包）

| 分类 | 包 |
|---|---|
| ✅ 纯 Python | `pydantic` `pyyaml` `requests` `openai` `anthropic` `google-genai` `mcp` `socksio` `packaging` `filelock` |
| ⚠️ 决策中 | `numpy`（若接受 Chaquopy 预编译、保留 memory repo 则留；否则用 no-op repo 砍掉） |
| ❌ 明确不要 | `tiktoken` `onnxruntime` `torch` `torchvision` `transformers` `sentence-transformers` `spacy` `mem0ai` `fastembed` `gpu-list` `pandas` `Pillow`（除非 vision 需要） `av` `rembg` `sherpa-onnx` `rapidocr-onnxruntime` `vosk` `pyaudio` `py7zz` `PySide6` `huggingface-hub`（若不下载 HF 模型） |

---

## 7. 落地路径（下一步）

1. **解耦 session store ↔ MemoryRepository**：给 `ConversationSessionPort` 的
   `save_memory_repo` 增加 no-op / 注入实现，使 `InMemorySessionStore` 不 import numpy；
   安卓端经 `core/chat_history/ports.py` 注册一个 IndexedDB/flat-file 后端。
2. **去掉 tiktoken**：按 §3 改 `compact_manager.py`，验证纯字符近似路径。
3. **切片清单固化成 `requirements-runtime-mobile-ai.txt` + `runtime_manifest.json` 新 profile**。
4. **确认 `ai/vision/message_content` 是否纯**（§5）。
5. **PoC**：在无 onnxruntime/huggingface/numpy 的干净 venv 里 import 该切片并跑一次
   `generate_character_brief` / `generate_chat_theme` / `CompactManager.count_tokens`。
