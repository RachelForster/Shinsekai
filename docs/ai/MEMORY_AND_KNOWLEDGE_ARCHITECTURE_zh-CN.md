# 长期记忆与知识库架构设计

> **状态**：生效（现行设计基准）
> **对应源码目录**：`ai/memory/`、`core/vector_store/`、`ai/knowledge/`、`core/knowledge/`、`core/storage/stores/knowledge_binding_store.py`、`application/memory/`、`application/knowledge/`、`application/chat/capabilities/{memory,knowledge}.py`、`ai/llm/template/session/context_blocks.py`、`sdk/adapters/memory.py`
> **单一事实源（SSOT）**：
> - 记忆与向量存储端口契约：`sdk/adapters/memory.py`
> - 本地混合检索引擎与中文分词：`core/vector_store/{sqlite_hybrid_store,fts_tokenizer}.py`
> - 上下文注入协议哨兵头与模板：`ai/llm/template/session/context_blocks.py`
> - 角色-资料库绑定关系：`core/storage/stores/knowledge_binding_store.py`（`shinsekai.db:character_knowledge_bindings`）
> **关联架构守卫测试**：
> - `test/unit/architecture/test_import_boundaries.py`
> - `test/unit/architecture/test_mobile_boundary.py`（`core/vector_store/*` 标为 `__desktop_only__ = True`，移动端自动退回 `NoopMemoryRepository`）
> - `test/unit/ai/memory/`、`test/unit/ai/knowledge/`、`test/unit/core/vector_store/`、`test/unit/application/knowledge/`

---

## 1. 核心职责与非目标（Non-goals）

### 核心职责

1. **零 PyTorch 重依赖的本地混合检索引擎（`core/vector_store/` + `ai/memory/backends/onnx_embedder.py`）**：基于 `SQLite + FTS5 + ONNX MiniLM`（384 维量化 `Xenova/paraphrase-multilingual-MiniLM-L12-v2`，纯 Python Viterbi 分词兜底）实现语义向量 + 关键词双路检索与 1-hop 实体扩展。
2. **可控、仿生、隔离的长期记忆体系（`ai/memory/`）**：通过 4 类正交作用域、3 种存档隔离模式、艾宾浩斯遗忘衰减与双粒度渲染（`detail_text` / `gist_text`）、零延迟规则召回规划（`RuleRecallPlanner`）、槽位覆盖去重及**基于播放已听结算的记忆学习**，防止“跨角色读心”“角色扮演污染玩家自设”和“未播完台词产生假记忆”。
3. **角色资料库 / 世界书（RAG，`ai/knowledge/` + `core/knowledge/` + `application/knowledge/`）**：支持 TXT、对话 JSON 以及零 Token 成本直写 SillyTavern / CCv2-CCv3 Lorebook JSON，按稳定 `Character.id` 外键绑定检索范围。

### 非目标（Non-goals）

- **不依赖重型外部向量数据库或强制 PyTorch**：已彻底迁移告别旧版 Qdrant / PyTorch 嵌入依赖（保留 `ai/memory/migration.py` 一次性安全迁移）；桌面端开箱运行，移动端自动降级 `NoopMemoryRepository`。
- **绝不在 LLM 刚吐出未播完文本时就写入长期记忆**：所有助手回复必须等待 `PlaybackSettlement` 确认用户真实听到后再进入记忆提取。
- **聊天子进程不直接多写同一份全局 SQLite/ONNX 引擎**：子进程通过 `SHINSEKAI_MEMORY_SERVICE_URL` 经鉴权 HTTP 代理（`ai/memory/operations.py`）访问主 Bridge 持有的全局引擎；单存档隔离记忆落在会话自身的 `history.db`。

---

## 2. 总体架构与双引擎协同

```mermaid
flowchart TD
    subgraph TURN["聊天回合注入与结算链路"]
        BC["BEFORE_CHAT 钩子\nPerception (100) -> Knowledge (100) -> Memory (150)"]
        PS["PlaybackSettlement (final=True)\n仅回传用户已听 said_content"]
    end

    subgraph MEM["长期记忆引擎 (HybridMemoryEngine & MemoryOrchestrator)"]
        Plan["RuleRecallPlanner (<1ms, 零 LLM)"]
        Decay["EbbinghausRetentionPolicy\nClear / Faded / Dormant + 唤醒"]
        Ext["MemoryExtractor + 去重 (0.92 / slot_key)\nMemoryWriteQueue (pending_queue.json)"]
    end

    subgraph KNOW["角色资料库 / 世界书 (HybridKnowledgeStore)"]
        Lore["Lorebook 直写 (零 LLM)"]
        KExt["TXT/JSON 切片 + KnowledgeExtractor"]
        KBind["SqliteKnowledgeBindingStore\nshinsekai.db FK -> characters(id)"]
    end

    subgraph VEC["共享底层向量能力"]
        Embed["OnnxMiniLmEmbedder (共享单例, 384-dim, 512 LRU)"]
        GlobalDb["data/memory/shinsekai_store.db\n(self_public / char_canon / char_cross_save / media_asset)"]
        SaveDb["history.db 内嵌 SqliteHybridStore\n(save_isolated)"]
        KnowDb["data/knowledge/knowledge_vectors.db\n(namespace=knowledge)"]
    end

    BC --> Plan --> GlobalDb
    Plan --> SaveDb
    GlobalDb --> Decay --> BC
    SaveDb --> Decay
    BC --> KBind --> KnowDb --> BC
    PS --> Ext --> GlobalDb
    Ext --> SaveDb
    Lore --> KnowDb
    KExt --> KnowDb
    Embed -. "向量化" .-> GlobalDb
    Embed -. "向量化" .-> SaveDb
    Embed -. "向量化" .-> KnowDb
```

---

## 3. 长期记忆核心机制（`ai/memory/`）

### 3.1 四类作用域与三种存档隔离模式

| 作用域 (`sdk/adapters/memory.py`) | 物理位置 | 语义与衰减属性 |
| --- | --- | --- |
| `self_public` | 全局 `shinsekai_store.db`（`owner_id="__self__"`） | 玩家本人的跨存档公共事实；动态衰减。 |
| `char_canon` | 全局 `shinsekai_store.db` | 角色固有核心设定 / 置顶（`pinned=True` 或 `kind="canon"`）；永不衰减（`R=1.0`）、免疫回档、采用更高相关性门槛（`min_relevance=0.48` / `min_score=0.60`）避免淹没动态记忆。 |
| `char_cross_save` | 全局 `shinsekai_store.db` | 角色跨存档共享的动态回忆；遵循艾宾浩斯衰减。 |
| `save_isolated` | 当前存档 `history.db` 内嵌 `SqliteHybridStore` | 仅限当前存档可见的独立记忆，随存档复制/删除/回档。 |

**三种存档模式（`sdk/adapters/session.py`）**：
1. **`shared`（普通聊天默认）**：读取 `self_public` + 当前出场角色的 `(char_canon, char_cross_save)` + 当前 `save_isolated`；写入落入全局（但当玩家扮演非自设角色即 `is_roleplay_player_persona` 为真时，所有非 canon 运行时写入自动重定向至 `save_isolated`，保护玩家真实自设）。
2. **`inherit_readonly`**：读取全局 + 当前存档，但**全部写入与召回强化仅作用于 `save_isolated`**，不改动全局库。没有存档的调用方（快速对话小窗）也可以用它召回，这时只读全局库；写入仍然需要存档。
3. **`isolated`（Story Mode 与 Novel Theater 自动默认）**：仅读取 `save_isolated` + 出场角色 `char_canon`，彻底屏蔽 `self_public` 与 `char_cross_save`。

> **零跨角色读心（Zero Telepathy）**：所有主检索与 1-hop 实体扩展均严格按当前会话 `active_character_names` 过滤 `owner_id`，未出场角色的记忆不会泄露。运行中切换模式（`set-memory-mode`）会记录 `_META_MEMORY_MODE_START_SEQ` 并递增 `_rollback_epoch`，防止旧回合被补抽入新作用域。

### 3.2 零延迟召回、混合打分与艾宾浩斯遗忘

1. **规则召回规划（`rule_recall_planner.py`）**：耗时 `<1ms`、零 LLM 调用；跳过 `chunk_feed`、`compact_summary` 与纯语气词；对感知回合自动剥离固定前缀并取最近 3 条观测；对短句（`<12` 字）或含指代词输入自动拼接上轮助手尾部 140 字；自动解析中/英/日相对时间（`temporal.py`）；当会话间隔 `>= 4h` 时触发唤醒模式，主动拉起未完成约定（`kind="promise"` 或 `importance >= 0.75`，绝不拉静态 canon）。
2. **混合检索与 1-Hop 实体扩展（`orchestrator.py` + `sqlite_hybrid_store.py`）**：
   - 使用 `fts_tokenizer.py`（中/日/韩 bigram + 拉丁词，最多 24 项 OR 查词）执行 FTS5 BM25 检索，叠加 NumPy 精确余弦矩阵点积；
   - 对强种子命中（`vec >= 0.42` 或 `fts >= 0.50` 或时间命中）经 `memory_entities` 表做同作用域 1-hop 实体扩展；
   - 过滤已覆盖（`superseded_by`）、3 轮冷却窗口（`recently_injected_ids`）与仍在当前上下文窗口内的回合（`in_window_turn_seqs`）；
   - 综合打分：`final_score = 0.65 * relevance + 0.25 * retention + 0.10 * importance`。
3. **艾宾浩斯衰减与双粒度层级（`ebbinghaus.py`）**：
   - 稳定度公式：$S = S_0 \cdot (1 + 0.6 \ln(1 + \text{recall\_count})) \cdot (0.4 + 2.6 \cdot \text{importance})$，基础天数 $S_0$：`episodic=4.5d`、`promise=8.0d`、`profile=14.0d`、`canon=\infty$；单次离线间隔超过 7 天的部分折减，保持率 $R(t) = e^{-\Delta t_{\text{eff}}/S}$。
   - **四档渲染**：`canon`（`[Canon]` 全文）、`clear`（`R >= 0.50`，`[Clear]` 全文 `detail_text`）、`faded`（`0.15 <= R < 0.50`，`[Faded impression]` 摘要 `gist_text`）、`dormant`（`R < 0.15`，物理永不删除，仅在强匹配唤醒时以 `[Awakened distant memory]` 呈现，每轮被动最多唤醒 2 条，工具主动检索放宽门槛）。被选中召回的记忆递增 `recall_count` 并刷新 `last_recalled_at`。

### 3.3 提取、去重、播放结算与回档级联

- **双粒度提取与去重（`extraction.py`、`deduplication.py`、`queue.py`）**：每积累 `DEFAULT_EXTRACT_INTERVAL_TURNS = 5` 轮用户对话或在 `before_compact` / 停机时触发后台提取（使用 `"memory"` 特性模型与 `usage_feature("memory")`），单块产出上限 8 条 `MemoryDraft`（强制拒绝由对话自动产生 `canon`）；有 `slot_key` 时覆盖旧值（标记 `superseded_by`），无 `slot_key` 时按 NFKC 精确匹配或余弦 `>= 0.92` 去重；失败写入暂存原子队列 `data/memory/pending_queue.json`。
- **播放已听结算（`playback_settlement.py`）**：`MemoryAutoHooks.message_added` 显式忽略带 `_playbackPending` 的助手回复；仅当 `PlaybackSettlement` 发布最终结算（`final=True`）时，通过 `feed_settled_reply()` 注入用户实际听到的 `said_content`（若该回合已被压缩折叠或早于上次提取点，则立即触发独立提取）。
- **回档与覆盖链拼接（`sqlite_hybrid_store.py`）**：聊天 `revert` / `reroll` 级联清理缓冲区、待写队列与全局/存档库中目标回合之后的非置顶动态记忆，并经 `_splice_deleted_supersede_links()` 自动重接被删记录的 `superseded_by` 链，恢复被覆盖前的旧槽位值。

---

## 4. 混合向量存储与角色资料库（`core/vector_store/` & `knowledge`）

### 4.1 `SqliteHybridStore` 双重用途

同一 `SqliteHybridStore` 引擎承载三类隔离数据：
1. **动态记忆表**（`memories`、`memories_fts`、`memory_entities`）：用于全局 `shinsekai_store.db` 与存档 `history.db`；
2. **静态向量切片表**（`vector_entries`、`vector_entries_fts`，含跨进程 `PRAGMA data_version` 矩阵缓存失效）：
   - `namespace="knowledge"`：存放于 `data/knowledge/knowledge_vectors.db`（`HybridKnowledgeStore`），供角色资料库/世界书按绑定 `knowledge_id` 多作用域检索；
   - `namespace="media_asset"`：存放于全局记忆库（`ai/memory/media_assets.py`），供立绘/场景/BGM 语义匹配模式复用。

### 4.2 资料库两条摄取路径与稳定绑定

- **路径 A：Lorebook / World Info JSON 直写（零 LLM 成本）**：`core/knowledge/lorebook.py` 识别 SillyTavern World Info / CCv2-CCv3 `character_book`，替换 `{{char}}`/`<char>` 宏并格式化为 `[Title] (keys)\ncontent` 直接入库（亦在导入第三方角色卡时经 `application/knowledge/import_lorebook.py` 自动触发，失败回滚）。
- **路径 B：TXT / 对话 JSON 抽取**：经 `chunk_dialogue_units` 切片后由 `KnowledgeExtractor` 提取设定条目（单条 `<= 800` 字）并按 `0.92` 阈值去重写入。
- **角色绑定外键**：`SqliteKnowledgeBindingStore` 在 `shinsekai.db` 以 `character_id REFERENCES characters(id) ON DELETE CASCADE` 关联角色，角色重命名自动保持绑定、删除自动级联清理。

---

## 5. 上下文注入协议（`ai/llm/template/session/context_blocks.py`）

- **固定 ASCII 哨兵头**：
  - 长期记忆：`[Shinsekai:memory]`（`MEMORY_CONTEXT_SPEC`，`MemoryAutoHooks.before_chat` 注册优先级 `MEMORY_BEFORE_CHAT_PRIORITY = 150`，严格晚于 `PerceptionAutoHooks` 的 `100`，使感知观测能够触发相关记忆召回）；
  - 角色资料库：`[Shinsekai:knowledge]`（`KNOWLEDGE_CONTEXT_SPEC`，`KnowledgeHooks.before_chat` 优先级 `100`）。
- **安全隔离与防重**：均作为临时 `system` 消息追加至 `BeforeChatContext.messages`（绝不写入持久化历史）；所有召回条目正文包裹于 `TextSection` 防止格式注入，并通过 `contains_any_context_marker()` 阻止同一请求重复注入。

---

## 6. 必须复用的既有抽象 & 常见反模式（Do / Don't）

### 必须复用（Do）

- **静态向量语义检索（立绘/资料库/新媒体域）**：复用 `core/vector_store/sqlite_hybrid_store.py:StaticVectorStorePort` 新开 `namespace` 并共享 `get_shared_onnx_embedder()`，不要另引 FAISS / Chroma / Qdrant 或重复加载模型。
- **扩展自定义记忆后端或嵌入模型**：通过 `sdk/adapters/memory.py` 协议与 `ai/memory/ports.py` 注册表接入。
- **读写角色资料库绑定**：使用 `SqliteKnowledgeBindingStore` / `application/knowledge/manage_knowledge.py`，不直接写旧版 `data/knowledge/knowledge.db`。
- **单测隔离**：使用 `core/vector_store/in_memory.py`（`InMemoryMemoryRepository` / `InMemoryStaticVectorStore`）与 `ai/memory/backends/in_memory.py:DeterministicHashEmbedder`。

### 常见反模式（Don't）

- **不要**在 `ai/memory/` 或 `application/chat/` 的移动端路径中顶层导入 `core/vector_store/`、`numpy` 或 `onnxruntime`（会被 `test_mobile_boundary.py` 拦截）。
- **不要**跳过 `PlaybackSettlement` 直接在 `MESSAGE_ADDED` 中提取带有 `_playbackPending` 的助手回复。
- **不要**允许对话提取或 `memory_remember`（非显式置顶）写入 `kind="canon"`，或绕过 `active_character_names` 过滤导致跨角色读心。
- **不要**在 `before_chat` 中把记忆/资料注入块直接写入持久化 `ConversationHistory`。

---

## 7. 相关文档

- [聊天运行时与 DAG 工作流架构](../chat/CHAT_RUNTIME_AND_WORKFLOW_zh-CN.md)
- [实时屏幕感知与视觉管线设计](PERCEPTION_AND_VISION_DESIGN_zh-CN.md)
- [统一提示词（Prompt）与全栈国际化（i18n）架构规范](../architecture/PROMPT_AND_I18N_ARCHITECTURE_PLAN_zh-CN.md)
- [统一存储架构规范](../architecture/STORAGE_ARCHITECTURE_PLAN_zh-CN.md)
