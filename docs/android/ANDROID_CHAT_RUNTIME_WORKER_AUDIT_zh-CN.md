# 安卓内嵌 Python —— 三线程聊天运行时逐行审计（历史归档）

> **状态**：历史归档（前期改造审计；文中 7 项改造点已全部落地并由 `test/unit/architecture/test_mobile_boundary.py` 持续守卫）
> **现行架构基准**：见 [`ANDROID_EMBEDDED_CHAT_RUNTIME_PLAN_zh-CN.md`](ANDROID_EMBEDDED_CHAT_RUNTIME_PLAN_zh-CN.md)
>
> [!NOTE]
> **落地纠偏说明**：
> - 改造点 #1–#7 均已完成合入；实际 Android 运行时复用完整 `PresentationWorker`（语音走 WebView `FrontendVoicePlaybackBackend`，#663/#664 已移除后端本地音频回退），经 `mobile_server.py` + `in_process_chat.py` 运行，不再以 `HeadlessSinkNode` 作为生产落点。
> - 移动端 TTS 白名单包含 8 个 HTTP/云端适配器，**不包含**下文早期列出的 `index_tts`。
> - 移动端已确定**移除 `numpy` 与 `mcp`**，并直接复用 Chaquopy 内置 stdlib `sqlite3`（`SqliteSessionStore` + `NoopMemoryRepository`），无需改用 IndexedDB；`pydantic-core` 与 `jiter` 通过 `scripts/build_android_wheels.py` 交叉编译 arm64 wheel。

> 原审计范围：`application/runtime/workers/` 下三个线程节点（`LLMWorker` /
> `DialogMediaWorker` / `PresentationWorker` + `HeadlessSinkNode`）及其传递依赖。

## 1. 三线程 = 三个 DAG 节点

工作流由 `sdk.graph.Dag` 按 YAML 编排（[workflow.py](../../application/runtime/workflow.py)）：

| 节点 | 文件 | 职责 | 桌面 default.yaml | headless.yaml |
|---|---|---|---|---|
| ① `LLMWorker` | [llm_worker.py](../../application/runtime/workers/llm_worker.py) | 对话/旁白生成（LLM 流、解析、工具、旁白对白事件） | ✅ | ✅ |
| ② `DialogMediaWorker` | [dialog_media_worker.py](../../application/runtime/workers/dialog_media_worker.py) | TTS 合成调度 + 立绘/媒体解析 | ✅ | ✅ |
| ③ 呈现节点 | [presentation_worker.py](../../application/runtime/workers/presentation_worker.py)（桌面）/ [headless_sink.py](../../application/runtime/workers/headless_sink.py)（headless） | 音频播放 + UI 呈现 / 静默 sink | `presentation_worker` | `headless_sink` |

公共基类：[base.py](../../application/runtime/workers/base.py)（`ThreadDagNode`，每节点一条 stdlib 线程）。

---

## 2. 公共基类 `base.py`

| import | 分类 | 说明 |
|---|---|---|
| `from config.config_manager import ConfigManager` | ⚠️ | 顶层硬 import，仅 `getCharacter` 兜底用。`ConfigManager` → `config.network_proxy`（subprocess）+ `config.tts_provider_config` + `config.mirror_env` + 文件 I/O。**改造点 1：懒 import。** |
| `from ..context import try_get_app_runtime` | ✅ | → `core.effects` + `ChatTurnService` + `ApplicationServices` + `sdk.agent`，纯 |

---

## 3. ① `LLMWorker`（对话/旁白生成）

| import | 分类 | 说明 |
|---|---|---|
| `from ai.vision.service import ChatVisionService`（顶层 + `__init__` 里实例化） | ❌ | **最重耦合**：`ChatVisionService` → `ai.vision.adapters.moondream` → `core.model_assets.service`（huggingface）+ `plugin_system.host` + `plugin_system.requirements.install` + `ai.tools.file_tools` → `core.media.file_operations`（subprocess）。视觉只在发图时用。**改造点 2：懒 import + 懒实例化（仅 attachments 非空时）。** |
| `from application.chat.capabilities import get_turn_context_pipeline` | ❌ | `capabilities/__init__.py` **顶层** import 了 `memory.py`，而 `memory.py` 第 30 行顶层 `from core.chat_history.sqlite_session_store import set_default_shared_memory_rollback` → **sqlite3 + `core.vector_store.sqlite_hybrid_store` → numpy**。**改造点 3：把 memory.py 的 sqlite_session_store import 改为懒加载。** |
| `capabilities/__init__.py` 顶层还 import `outfit.py` | ⚠️ | `outfit.py` → `core.chat_history.storage` → sqlite_session_store → numpy。**改造点 4：outfit 的 storage import 懒化。** |
| `capabilities/perception.py` / `knowledge.py` | ✅ | 重依赖（torch/onnxruntime/plugin_system）都在函数内**懒 import**，顶层只有 `contracts`。无需改。 |
| 其余（template localization / chat_history.identity / media.chat_attachments / messaging / formats / stream_events / i18n / sdk.*） | ✅ | 纯 Python |

> 结论：`LLMWorker` 的"旁白/对白流式事件"逻辑本身 100% 可复用；要动的只有
> ②（vision）和 ③④（memory/outfit 的 sqlite/numpy 顶层 import）。

---

## 4. ② `DialogMediaWorker`（TTS 合成）

| import | 分类 | 说明 |
|---|---|---|
| `from application.chat.dialog_media import AssetLookupStrategy, SpriteAssetResolver, TtsGenerationStrategy` | ✅ | → `ai.tts.model_session`（`filelock`，纯）+ `ai.tts.voice_tags`（`re`，纯）+ resolver（`yaml` + `config.*`）+ lookup（纯）。轻。 |
| `default_dialog_media_handler_chain()`（`_init_app` 时调用） | ⚠️ | → `plugin_system.host.get_plugin_dialog_media_handlers`（插件系统）+ `handlers/dialog_media` → `application.chat.dialog_media` + `voice_archive` + `core.effects` + `config.sprite_groups`。**改造点 5：安卓给 no-op 插件宿主，handler 链只保留内置部分。** |
| TTS 真正合成走 `ai.tts` manager（startup 注入） | ⚠️ | TTS **适配器**（`gpt_sovits`/`fish_audio`/`qwen3_tts`/`genie_tts`）用 **subprocess 起本地 TTS 服务进程** + requests；`server_process.py` 是 `subprocess.Popen`。安卓端只启用 **HTTP-only** 适配器（`cosyvoice`/`index_tts`/`local_http` 走 requests，无子进程）或远端 TTS。**改造点 6：按平台白名单加载 TTS 适配器。** |

---

## 5. ③ 呈现节点

| 节点 | import | 分类 | 说明 |
|---|---|---|---|
| `PresentationWorker`（语音播放） | 无原生音频库 | ✅ | 后端本地播放回退已移除（#663）：语音只经 `FrontendVoicePlaybackBackend` 交给 React 舞台播放，没有前端舞台时直接判为不可播放。 |
| `PresentationWorker` | `default_presentation_handler_chain()` → `plugin_system.host.get_plugin_ui_handlers` + `handlers/presentation` → `ai.asr.asr_adapter`（vosk/sherpa） | ❌ | ASR 重依赖（`sherpa_onnx.py` 顶层 import `core.model_assets.service` huggingface）。桌面专用。 |
| `HeadlessSinkNode`（headless） | `sdk.graph` + `sdk.messages` + `base` | ✅ | 纯；只继承 base 的 ConfigManager 耦合（改造点 1）。**这是安卓的落点。** |

---

## 6. 懒加载改造点清单（按优先级）

| # | 位置 | 改动 | 砍掉的依赖 |
|---|---|---|---|
| 1 | `workers/base.py` | `ConfigManager` 顶层 import 改为 `getCharacter` 内懒 import | network_proxy(subprocess) / tts_provider_config / 大配置面 |
| 2 | `workers/llm_worker.py` | `ChatVisionService` 懒 import + 懒实例化（attachments 非空才建） | huggingface / plugin_system / file_tools(subprocess) |
| 3 | `capabilities/memory.py` | `from core.chat_history.sqlite_session_store import ...` 顶层 → 函数内懒 import | sqlite3 + `vector_store.sqlite_hybrid_store`(numpy) |
| 4 | `capabilities/outfit.py` | `core.chat_history.storage` 顶层 → 懒 import | sqlite3 + numpy（经 storage→sqlite_session_store） |
| 5 | handler 链（`dialog_media`/`presentation`） | 安卓端注入 no-op `plugin_system.host` 的 plugin-handler 查询 | plugin_system |
| 6 | `ai/tts` 适配器 | 平台白名单：安卓只加载 HTTP-only TTS（cosyvoice/index_tts/local_http），禁用 `server_process`(subprocess) 类 | TTS 子进程 |
| 7 | `ai/asr` | 安卓不加载 `sherpa_onnx`/`vosk`（`asr_adapter.py` 已做懒 import，仅 `sherpa_onnx.py` 顶层 huggingface 需规避） | sherpa-onnx / vosk / huggingface |

---

## 7. 该切片"该打哪几个包"（三线程运行时版）

| 分类 | 包 |
|---|---|
| ✅ 纯 Python | `pydantic` `pyyaml` `requests` `openai` `anthropic` `google-genai` `mcp` `socksio` `filelock` `packaging` `opencc-python-reimplemented` |
| ⚠️ 决策中 | `numpy`（改造点 3/4 落地后可**彻底去掉**）；`sqlite3`（stdlib，安卓用 InMemory/IndexedDB 会话后端替代） |
| ❌ 不要 | `tiktoken` `onnxruntime` `torch` `torchvision` `transformers` `sentence-transformers` `spacy` `mem0ai` `fastembed` `gpu-list` `pandas` `av` `rembg` `sherpa-onnx` `rapidocr-onnxruntime` `vosk` `pyaudio` `huggingface-hub` |

---

## 8. 落地 PoC 验证点

干净 venv（仅装 ✅ 清单）里依次验证：

1. `from application.runtime.workers.llm_worker import LLMWorker`（不 import huggingface/numpy）——需先落地改造点 1/2/3/4。
2. `from application.runtime.workers.dialog_media_worker import DialogMediaWorker`。
3. `from application.runtime.workers.headless_sink import HeadlessSinkNode`。
4. 用 `headless.yaml` + 注入的 `app_runtime` 跑一次 `LLMWorker → DialogMediaWorker → HeadlessSinkNode` 的空转，确认三条队列事件流与桌面一致。
