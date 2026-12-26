# Shinsekai 统一存储架构规范

> **状态**：生效（现行存储与资产打包基准规范；原 P1–P4 迁移计划已全部落地，保留原文件名以兼容历史外链）
> **对应源码目录**：`sdk/adapters/storage.py`、`sdk/host/{file_io,path_utils}.py`、`core/storage/`、`core/packaging/`、`config/{models,backend_port,config_manager,yaml_fallback,mcp_config}.py`、`application/runtime/stores.py`
> **单一事实源（SSOT）**：
> - 全部 `data/` 路径解析：`core/storage/layout.py`（`StorageLayout`）
> - 持久化抽象端口：`sdk/adapters/storage.py`
> - 主业务库 Schema 迁移：`core/storage/migrations/main_db.py`（`MAIN_DB_MIGRATIONS`）
> - 角色/背景/特效打包与导入导出：`core/packaging/`
> **关联架构守卫测试**：
> - `test/unit/architecture/test_import_boundaries.py`
> - `test/unit/architecture/test_bridge_resource_boundaries.py`
> - `test/unit/architecture/test_config_layout_boundaries.py`
> - `test/unit/core/storage/`、`test/unit/core/packaging/`

---

## 1. 核心职责与非目标（Non-goals）

### 核心职责

1. **分层持久化架构**：按访问特征将数据划分为三层——小体积低频声明式配置使用原子 YAML/JSON 文档存储（`FileDocumentStore`）；高频实体目录与跨实体关联统一落入主业务库 `data/shinsekai.db`（`SqliteEngine` + `core/storage/stores/`）；独立存档库（`history.db`）、长期记忆库（`shinsekai_store.db`）、资料库（`knowledge.db`）与 `AgentStore` 物理分库但生命周期统一纳管于 `StorageHub`。
2. **稳定主键与零写放大**：角色、背景、特效以「关键索引列 + 单行 `payload_json`」存入 SQLite，角色以不可变 `id`（UUID 或自设 `"__self__"`）作为关联主键，消除全量 YAML 重写放大与改名级联断裂。
3. **原子落盘、崩溃恢复与并发隔离**：统一通过 `sdk/host/file_io.py:durable_rename` 与 SQLite WAL 事务保证写入原子性；目录前缀重命名通过两阶段日志（`PrefixRelocationJournal`）防中断损坏；资产打包通过 `tempfile.TemporaryDirectory()` 与路径穿越校验实现并发安全导入导出。

### 非目标（Non-goals）

- **禁止业务代码直接读写 `data/` 文件或硬编码 `Path.cwd()`**：`application/`、`ai/`、`config/`、`frontend_bridge_core/`、`plugin_system/` 均不得手写 `open()`、`yaml.safe_dump`、`json.dump` 或裸 `sqlite3.connect` 访问业务配置与实体目录。
- **不做双套重复 Model / ORM**：直接使用 `config/models/` 中的纯内存 Pydantic 模型，不另造 ORM Entity + Mapper；旧字段兼容清洗统一放入 `Codec.decode()` 的 `pre_decode` 钩子。
- **不将 `StorageHub` / `ConfigManager` 当全局单例扩散**：装配根仅驻留在 `application/runtime/stores.py`，下游消费方按窄端口（`ReadableDocument`、`CharacterCatalogPort` 等）注入。

---

## 2. 分层存储拓扑

```mermaid
flowchart TD
    Root["application/runtime/stores.py\nAppStores & build_app_stores()"]
    Hub["core/storage/hub.py\nStorageHub (顺序 migrate_all / 诊断 statuses / 逆序 close_all)"]
    Layout["core/storage/layout.py\nStorageLayout (唯一 data/ 路径解析源)"]

    subgraph DOC["FileDocumentStore (YAML/JSON + RLock + mtime 增量重载 + durable_rename)"]
        ApiYaml["data/config/api.yaml"]
        SysYaml["data/config/system_config.yaml"]
        McpYaml["data/config/mcp.yaml"]
        PresetsJson["data/config/user_prompt_presets.json"]
        PairedYaml["data/config/paired_devices.yaml"]
        UiJson["data/state/ui_state.json"]
    end

    subgraph MAINDB["SqliteEngine: data/shinsekai.db (WAL / FK=ON / ContextVar 嵌套事务)"]
        Chars["SqliteCharacterCatalog (characters)"]
        Bgs["SqliteBackgroundCatalog (backgrounds)"]
        Effs["SqliteEffectCatalog (effects)"]
        Convs["SqliteConversationStore (conversations)"]
        KBind["SqliteKnowledgeBindingStore (character_knowledge_bindings)"]
        Rem["UnifiedReminderStore (reminders & reminder_heartbeat)"]
        Usage["SqliteUsageStore (usage_events, 400 天留存)"]
    end

    subgraph ISOLATED["独立物理库 (动态注册至 StorageHub 生命周期)"]
        HistDb["data/chat_history/{session}/history.db"]
        MemDb["data/memory/shinsekai_store.db"]
        KnowDb["data/knowledge/knowledge.db"]
        AgentDb["data/agent/agent.sqlite3"]
    end

    Root --> Hub
    Root --> Layout
    Hub --> DOC
    Hub --> MAINDB
    Hub -. "register_or_replace / close_all" .-> ISOLATED
```

---

## 3. SOLID 抽象契约（`sdk/adapters/storage.py`）

`sdk/adapters/storage.py` 仅依赖 Python 标准库，定义跨层与测试替身共享的最小端口协议：

| 协议 / 值对象 | 职责与核心方法 |
| --- | --- |
| `BackendKind` / `BackendStatus` | 可观测性快照（`name`、`kind: yaml\|json\|sqlite\|memory`、`location`、`healthy`、`schema_version`、`detail`）。 |
| `ManagedBackend` | 统一生命周期契约：`name`、`status() -> BackendStatus`、`close()`。 |
| `Migratable` | 幂等迁移契约：`migrate()`。 |
| `Codec[T]` | 纯内存编解码与旧数据清洗：`decode(raw)`、`encode(value)`、`default()`。 |
| `ReadableDocument[T_co]` / `DocumentStore[T]` | 整文档读写：`revision`、`get()`、`save(value)`、`update(mutator)`。 |
| `ReadableCatalog[K, T_co]` / `CatalogStore[K, T]` | 按主键单条原子存取：`revision`、`get(key)`、`list_all()`、`put(item)`、`patch(key, mutator)`、`delete(key)`。 |
| `UnitOfWork` | 跨仓储单事务边界：`with uow.atomic():`（支持嵌套保存点）。 |

单元测试替身位于 `core/storage/in_memory.py`（`InMemoryDocumentStore`、`InMemoryCatalogStore`、`NoopUnitOfWork`），可零磁盘副作用验证全部业务用例。

---

## 4. `core/storage/` 基础设施与主库 Schema

### 4.1 核心组件

| 模块 | 核心实现与特性 |
| --- | --- |
| `core/storage/layout.py` | `StorageLayout(project_root)` 统一解析 `data/` 下全部子目录（`config/`、`state/`、`cache/`、`models/`、`runtime/`、`memory/`、`chat_history/`、`documents/`、`agent/`、`legacy_backup/`）与 `shinsekai.db`、`.storage_migration.lock`，全部辅助方法内置路径穿越检查。 |
| `core/storage/codecs.py` | `PydanticYamlCodec[M]` 与 `PydanticJsonCodec[M]`，支持注入 `pre_decode` 规范化函数（如 `normalize_api_config_dict`、`normalize_system_config_dict`、`normalize_user_prompt_presets_dict`）。 |
| `core/storage/file_store.py` | `FileDocumentStore[T]`：内置 `RLock`、`(mtime_ns, size)` 增量重载缓存、SHA-256 `revision`、临时文件 `fsync` + `durable_rename(..., replace=True)` 原子发布。 |
| `core/storage/sqlite_engine.py` | `SqliteEngine`：实现 `ManagedBackend` + `Migratable` + `UnitOfWork`；强制 `WAL`、`foreign_keys=ON`、`busy_timeout=5000ms`、`synchronous=NORMAL`、空闲连接池（上限 8）；基于 `ContextVar` 支持 `BEGIN IMMEDIATE` 外层事务与 `SAVEPOINT sp_<depth>` 嵌套事务；按 `PRAGMA user_version` 顺序迁移并拒绝降级。 |
| `core/storage/sqlite_catalog.py` | 通用 `SqliteCatalogStore[T]` + `IndexedColumn[T]`（索引列 + `payload_json`），并维护 `_catalog_meta` 修订号。 |
| `core/storage/prefix_relocation_journal.py` | `FilePrefixRelocationJournal` 与 `recover_pending_prefix_relocations()`：保护角色立绘前缀重命名免受进程中途崩溃破坏。 |
| `core/storage/chat_theme_store.py` | `read_chat_theme_manifest()`：统一读取聊天舞台皮肤清单。 |
| `core/storage/hub.py` | `StorageHub`：按注册顺序 `migrate_all()`、聚合 `statuses()`、支持动态 `register_or_replace()` / `unregister()`（供按需加载的记忆/资料库接入）以及幂等逆序 `close_all()`。 |

### 4.2 主业务库（`data/shinsekai.db`）表与仓储清单

Schema 迁移定义于 `core/storage/migrations/main_db.py`（`MAIN_DB_MIGRATIONS`）：
- **v1（`_migrate_v1`）**：建立核心业务表与索引；
- **v2（`migrate_v2_self_persona_display_name`，位于 `self_persona_migration.py`）**：将内置自设（`id = "__self__"`）旧显示名字段迁移为直接可重命名的 `name`。

| 数据表 | 对应仓储（`core/storage/stores/`） | 说明 |
| --- | --- | --- |
| `_catalog_meta` | `SqliteCatalogStore` | 按表维护目录级 `revision` 令牌。 |
| `storage_migrations` | `LegacyDataMigrator` | 记录幂等迁移键（5 项 `MIGRATION_KEYS`：`v1_import_characters`、`v1_import_backgrounds`、`v1_import_effects`、`v1_import_conversations`、`v1_import_reminders` + `knowledge_bindings` 合并）。 |
| `characters` | `SqliteCharacterCatalog`（`CharacterCatalogPort`） | 含 `id`、`name`、`sprite_prefix` 索引列与 `payload_json`；独立追踪 `characters` 与 `characters:static` 修订号。 |
| `backgrounds` | `SqliteBackgroundCatalog`（`BackgroundCatalogPort`） | 背景组目录。 |
| `effects` | `SqliteEffectCatalog`（`EffectCatalogPort`） | 音效/特效目录。 |
| `conversations` | `SqliteConversationStore`（`ConversationRecord`） | 会话索引元数据（原散落 JSON 已归并）。 |
| `character_knowledge_bindings` | `SqliteKnowledgeBindingStore` | 角色-资料库绑定，外键关联 `characters(id) ON DELETE CASCADE`，`created_at` 为 `TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP`。 |
| `reminders` & `reminder_heartbeat` | `UnifiedReminderStore` | 统一日程提醒与心跳记录。 |
| `usage_events` | `SqliteUsageStore` | 模型用量计量事件（400 天滚动留存 `USAGE_RETENTION_SECONDS`）。 |

> 另有 `YamlPairedDeviceStore`（`core/storage/stores/paired_device_store.py`）封装 `FileDocumentStore[PairedDevicesDocument]` 管理 `data/config/paired_devices.yaml`。

### 4.3 存量用户自动迁移（`LegacyDataMigrator`）

启动装配 `build_app_stores()` 在执行 `hub.migrate_all()` 后自动运行 `LegacyDataMigrator`：通过跨进程文件锁（`data/.storage_migration.lock`，Windows `msvcrt` / POSIX `fcntl`）防止多进程并发迁移，按事务幂等导入历史 YAML/JSON/旧提醒与知识绑定库，并将旧文件归档至 `data/legacy_backup/` 以便容灾回溯。

### 4.4 领域模型纯净化约束（`config/models/`）

- 全部领域模型（`ApiConfig`、`SystemConfig`、`Character`、`Background`、`Effect`、`McpConfig`、`UserPromptPresetLibrary`、`RemoteAccessConfig`、`UiRuntimeState` 等）保持纯内存、零磁盘 I/O（已移除 `pydantic.FilePath`，不再修改 `os.environ`）；原 `config/schema.py` 与 `config/character_config.py` 已永久删除。
- 业务编辑模型允许按需变更与校验，**只读列表摘要投影**（如 `CharacterSummary`、`PairedDeviceRecord`）强制声明 `ConfigDict(frozen=True)`。
- 窗口几何与启动记忆等高频 UI 运行态已从 `system_config.yaml` 剥离至 `data/state/ui_state.json`（`UiRuntimeState`，由 `_SystemConfigYamlCodec` 排除落盘），防止拖动窗口反复改写主配置文件。

---

## 5. 统一资产打包层（`core/packaging/`）

所有资产打包、解包与第三方角色卡导入统一收口于 `core/packaging/`（`tools/file_util.py` 仅保留薄兼容转发）：

| 能力 | 核心模块 | 关键契约 |
| --- | --- | --- |
| **安全 Zip 原语** | `zip_io.py` | 强制 `tempfile.TemporaryDirectory()` 隔离并发、`safe_extract_zip()` 防路径穿越（Zip Slip）、失败时 `rollback_staged_assets()` 清理暂存文件。 |
| **角色包（`.char` / `.cha`）** | `character_package.py`、`character_package_{export,import,assets}.py`、`character_voice_refs.py` | 透传 `Character.model_dump(mode="json", exclude=RESERVED_CHARACTER_PACKAGE_FIELDS)`，排除集合为 `{"id", "display_name", "is_builtin", "pinned", "undeletable", "avatar_state_history"}`，彻底根除新增字段导出静默丢失；完整打包 `character.yaml`、`manifest.json`、立绘、口型包（`mouth-sync/`）、指纹校验后的过渡视频（`transitions/`）、多形态模型及依赖闭包（`avatars/<kind>/`）与多情绪参考音频；导入时分配新 UUID 并由宿主重建 `.dependencies.json`。 |
| **SillyTavern 角色卡导入** | `character_card_parser.py`、`character_card_import.py`、`charx_card.py`、`png_chunks.py` | 支持 CCv2 / CCv3 PNG、JSON 与 `.charx` 归档解析，并提取内嵌 `character_book` 资料书。 |
| **背景 / 特效包** | `background_package.py`（`.bg`）、`effect_package.py`（`.ef`/`.effect`） | 基于 `BackgroundCatalogPort` / `EffectCatalogPort` 与 `zip_io` 原子导入导出。 |
| **离线可游玩 VN 导出** | `vn_export_package.py`、`vn_export_media.py`、`vn_player_assets/` | 将选定对话历史、立绘/CG、主题变量与音频封装为独立静态 HTML/CSS/JS 视觉小说包。 |

---

## 6. 必须复用的既有抽象 & 常见反模式（Do / Don't）

### 必须复用（Do）

- **路径解析**：一律通过 `StorageLayout(project_root)` 获取 `data/` 下文件路径，并通过 `sdk/host/path_utils.py` 校验用户可控路径边界。
- **配置与实体存取**：在 `application/` 中注入 `ReadableDocument` / `DocumentStore` / `CharacterCatalogPort` / `BackgroundCatalogPort` / `EffectCatalogPort` 等窄端口；新库表迁移按序追加到 `MAIN_DB_MIGRATIONS`。
- **事务与原子落盘**：跨表更新使用 `with engine.atomic():`；底层媒体/缓存文件落盘使用临时文件 `fsync` + `sdk/host/file_io.py:durable_rename(..., replace=True)`。
- **资产包处理**：扩展 `.char` / `.bg` / `.effect` / 角色卡导入导出时复用 `core/packaging/zip_io.py` 与对应 `*_package.py`。
- **单元测试**：使用 `InMemoryDocumentStore`、`InMemoryCatalogStore`、`NoopUnitOfWork` 替代真实磁盘文件。

### 常见反模式（Don't）

- **不要**在业务层硬编码 `Path("data/...")`、`Path.cwd()` 或绕过 `StorageLayout` 拼接路径。
- **不要**直接 `open()` / `yaml.safe_dump()` / `sqlite3.connect()` 读写配置、角色、背景、特效、会话索引、提醒或绑定表。
- **不要**把历史路径 `config/schema.py`、`config/character_config.py` 重新引入代码或文档，也不要通过 `tools/file_util.py` 新增打包逻辑。
- **不要**在 `config/models/` 中使用 `pydantic.FilePath` 或在模型校验器内执行磁盘 I/O / 环境变量修改。
- **不要**在导入导出时在工作目录创建 `./temp_*_{pid}` 临时目录；必须使用 `tempfile.TemporaryDirectory()`。

---

## 7. 相关文档

- [全局系统架构总览](SYSTEM_ARCHITECTURE_OVERVIEW_zh-CN.md)
- [配置模型、Provider 规格与适配器注册体系](CONFIG_AND_PROVIDER_SPECS_zh-CN.md)
- [项目结构与依赖边界](../PROJECT_STRUCTURE.md)
- [多形态角色高层设计与协作契约](../avatar/CHARACTER_AVATAR_HIGH_LEVEL_DESIGN_zh-CN.md)
