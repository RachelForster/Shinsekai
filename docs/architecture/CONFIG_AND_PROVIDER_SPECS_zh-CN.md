# 配置模型、Provider 规格单一事实源与适配器注册体系

> **状态**：生效（现行设计基准）
> **对应源码目录**：`config/`（`models/`、`specs/`、`providers/`、`character_ops/`、`background_ops/`、`env/`、`sprites/`、`backend_port.py`、`config_manager.py`、`mcp_config.py`）、`core/adapters/`、`sdk/adapters/`、`frontend/src/shared/config/`、`frontend/src/entities/config/`
> **单一事实源（SSOT）**：
> - 内置 AI Provider 元数据与能力分类：`config/specs/{llm,tts,asr,t2i,vision}.py` → `python -m config.specs.sync` → `frontend/src/shared/config/generatedProviderSpecs.json`
> - 持久化配置模型、字段默认值与数值边界：`config/models/{api_settings,system_settings,llm_routing,remote_access}.py` → `python -m config.models.sync` → `frontend/src/shared/config/generatedConfigTypes.ts` 与 `generatedConfigDefaults.json`
> - 跨层适配器契约：`sdk/adapters/*.py`
> **关联架构守卫测试**：
> - `test/unit/architecture/test_config_layout_boundaries.py`
> - `test/unit/architecture/test_system_config_contract.py`
> - `test/unit/architecture/test_perception_config_contract.py`
> - `test/unit/architecture/test_import_boundaries.py`
> - `frontend/src/test/shared/config/providerSpecs.test.ts`
> - `frontend/src/test/shared/config/configDefaults.test.ts`

---

## 1. 核心职责与非目标（Non-goals）

### 核心职责

1. **纯内存配置域建模（`config/models/`）**：以 Pydantic 模型定义全部持久化配置与目录实体（`ApiConfig`、`SystemConfig`、`Character`、`Background`、`Effect`、`McpConfig`、`UserPromptPresetLibrary`、`RemoteAccessConfig`、`UiRuntimeState` 等），封装字段校验、边界约束（`ge`/`le`）、历史字段清洗（`normalize_*_dict`）以及跨语言类型/默认值生成。
2. **Provider 规格单一事实源（`config/specs/`）**：集中声明所有内置 LLM / TTS / ASR / T2I / Vision Provider 的规范 ID、别名映射、默认 Base URL / 默认模型、能力分类（云端 / 本地、是否需要工作目录、是否支持 Flex tier / Whisper 模型等），通过同步脚本单向投影到前端，消除前后端双重硬编码。
3. **窄端口配置访问与实体变更操作（`config/backend_port.py`、`config/character_ops/`、`config/background_ops/`）**：通过 `ConfigBackendPort` 隔离底层存储引擎（`core/storage/`），将角色、背景等复合实体的并发安全修改收口为声明式操作模块。
4. **统一适配器注册与发现（`core/adapters/` + `sdk/adapters/`）**：为 LLM / TTS / ASR / T2I / Vision / Memory / Session / Avatar / DialogFormat 等能力域提供线程安全、内置与插件隔离的注册表及无副作用自动发现机制。

### 非目标（Non-goals）

- **`config/` 不做直接磁盘引擎管理**：不导入 `sqlite3`、`core/storage/`、`ai/`、`application/`、`frontend_bridge_core/` 或 `plugin_system/`；不使用会触发磁盘 `os.stat` 的 `pydantic.FilePath`；不在模型校验期修改 `os.environ`。
- **`config/specs/` 不持有运行时适配器实例**：规格表仅描述静态元数据与分类谓词，不直接 import 具体适配器实现类或第三方 SDK。
- **`core/adapters/` 不承载业务路由或配置读取**：注册表只负责键归一化、注册隔离、构造参数过滤与实例化，不直接读写 `ConfigManager` 或 `ApiConfig`。
- **禁止在前端、Standalone 或业务模块维护第二份 Provider / 默认值清单**：任何分类判断、默认端点、数值范围必须回溯到单一事实源。

---

## 2. 总体架构与跨语言同步链路

```mermaid
flowchart LR
    subgraph PY_SSOT["Python 单一事实源 (config/)"]
        Models["config/models/*.py\nPydantic 模型 + ge/le 边界"]
        Specs["config/specs/*.py\nLLM/TTS/ASR/T2I/Vision 规格"]
        Providers["config/providers/*.py\n凭据/端点/路由解析"]
    end

    subgraph SYNC["同步脚本 (CI & 守卫校验)"]
        ModelSync["python -m config.models.sync"]
        SpecSync["python -m config.specs.sync"]
    end

    subgraph FE_GEN["前端只读生成产物 (禁止手改)"]
        GenTypes["generatedConfigTypes.ts"]
        GenDefaults["generatedConfigDefaults.json"]
        GenSpecs["generatedProviderSpecs.json"]
    end

    subgraph FE_CONSUME["前端消费门面"]
        ProviderFacade["shared/config/providerSpecs.ts\n谓词 & 规范化"]
        DefaultsFacade["shared/config/configDefaults.ts\n& perceptionDefaults.ts"]
        EntitySchema["entities/config/schema.ts\nSchemaDrivenForm"]
        Standalone["shared/platform/standalone/\n离线客户端适配"]
    end

    Models --> ModelSync --> GenTypes
    Models --> ModelSync --> GenDefaults
    Specs --> SpecSync --> GenSpecs
    Specs --> Providers

    GenSpecs --> ProviderFacade --> EntitySchema
    ProviderFacade --> Standalone
    GenTypes --> EntitySchema
    GenDefaults --> DefaultsFacade --> EntitySchema
    DefaultsFacade --> Standalone
```

---

## 3. 配置包结构与模型体系（`config/`）

`test/unit/architecture/test_config_layout_boundaries.py` 强制锁定 `config/` 的子包布局：19 个历史根目录模块（如旧 `config/schema.py`、`config/character_manager.py`、`config/llm_defaults.py`）已永久退役，且 **`config/` 下每个 `.py` 文件严格要求 `<= 500` 行**。

### 3.1 子包职责一览

| 子包 / 文件 | 核心职责 | 关键符号 |
| --- | --- | --- |
| `config/models/` | 纯内存 Pydantic 模型、常量不变式与前端类型同步 | `ApiConfig`、`SystemConfig`、`LlmRoutingSettings`、`Character`、`CharacterSummary`、`Background`、`Effect`、`McpConfig`、`UserPromptPresetLibrary`、`RemoteAccessConfig`、`PairedDevicesDocument`、`UiRuntimeState`、`AppConfig`、`sync.py` |
| `config/specs/` | 内置 AI Provider 单一事实源与前端 JSON 同步 | `LlmProviderSpec`、`TtsProviderSpec`、`AsrProviderSpec`、`T2iProviderSpec`、`VisionProviderSpec`、`sync.py` |
| `config/providers/` | 基于 `specs/` 解析运行时端点、凭据、特性路由与构造参数 | `resolve_llm_base_url`、`extract_llm_api_credentials`、`merge_llm_factory_kwargs`、`filter_kwargs_for_ctor`、`llm_features.py`、`perception.py`、`tts_cloud.py`、`tts_server.py`、`tts_emotion_cues.py`、`t2i.py`、`vision.py` |
| `config/character_ops/` | 角色实体的线程安全变更操作与目录前缀两阶段迁移 | `CharacterPersistenceTarget`、`CHARACTER_MUTATION_LOCK`、`PrefixRelocationJournalPort`、`profile.py`、`sprites.py`、`groups.py`、`relations.py`、`voices.py`、`voice_references.py`、`prefix_relocation.py` |
| `config/background_ops/` | 背景实体的线程安全变更操作 | `BackgroundPersistenceTarget`、`BACKGROUND_MUTATION_LOCK`、`profile.py`、`sprites.py`、`bgms.py` |
| `config/env/` | 特性开关（fail-closed）与网络镜像/代理环境变量应用 | `FeatureFlag`、`FeatureFlagConfigManager`、`apply_mirror_environment`、`apply_network_proxy_environment`、`normalize_proxy_url` |
| `config/sprites/` | 立绘文件指纹、分组匹配、口型清单读取与语音类型归一化 | `get_character_assets`、`iter_character_asset_banks`、`sprite_fingerprint`、`read_manifest`、`valid_mouth_sync`、`normalize_sprite_voice_types` |
| `config/backend_port.py` | 窄持久化端口协议 | `ConfigBackendPort` |
| `config/config_manager.py` | 兼容门面（优先委托已绑定的 `ConfigBackendPort`，未绑定时退回原子 YAML） | `ConfigManager`、`bind_backend`、`unbind_backend` |
| `config/mcp_config.py` | `data/config/mcp.yaml` 的原子读写 | `read_mcp_config`、`write_mcp_config`、`default_mcp_config` |

### 3.2 核心模型设计约束

1. **防 `None` 污染与不可变摘要**：
   - 持久化字段统一借助 `config/models/common.py` 的 `DefaultIfNone[T]` 处理历史配置中的显式 `null`。
   - 列表视图等只读投影（如 `CharacterSummary`、`PairedDeviceRecord`）使用 `ConfigDict(frozen=True)`，避免调用方意外就地修改缓存对象。
2. **自设（Self Persona）不变式**：
   - 内置自设通过不可变主键 `SELF_PERSONA_ID = "__self__"` 与立绘目录前缀 `SELF_PERSONA_SPRITE_PREFIX = "__self__"` 识别（`Character._enforce_self_persona_invariants`），允许用户自由重命名显示名（默认 `SELF_PERSONA_NAME = "自设"`），不依赖显示名做身份判断。
3. **LLM 特性级四档模型路由（`config/models/llm_routing.py`）**：
   - `LLM_FEATURES` 统一声明 7 个可独立路由的特性槽位：`memory`、`compact`、`proactive`、`perception`、`stage_cues`、`agent_main`、`agent_quick`（其中后 3 者不继承主模型 Flex 服务层）。
   - `LLM_TIERS` 定义 3 个固定二级档位（`tier_save`「省」默认承接 `proactive`/`memory`/`compact`、`tier_fast`「快」默认承接 `stage_cues`/`perception`/`agent_quick`、`tier_strong`「强」默认承接 `agent_main`），连同主聊天模型构成设置中心的四档分配模型，并经 `config.models.sync` 同步给前端 `entities/config/{llmRoutingSchema,llmTierSchema}.ts`。
   - `LlmRoutingSettings` 混入 `ApiConfig`，通过 `secondary_model_for(feature)` 解析（未选定具体模型的档位自动回退主聊天模型）。
4. **旧配置清洗与 fail-closed 语义**：
   - 历史字段迁移统一放入 `normalize_api_config_dict()`、`normalize_saved_api_config_dict()`、`normalize_system_config_dict()`（由 `core/storage/codecs.py` 的 `pre_decode` 钩子调用），保持模型主体纯净。
   - `SystemConfig.story_system_enabled` 采用 fail-closed 规范化，异常值自动回退安全默认值并通过非持久化字段 `story_system_enabled_diagnostic` 记录诊断原因。
5. **`config.models.sync` 生成机制**：
   - `EXPORTED_MODELS` 导出 `LlmSecondaryModel`、`ApiConfig`、`RemoteAccessConfig`（前端别名 `SystemRemoteAccessConfig`）与 `SystemConfig`。
   - 同时提取字段 Pydantic `ge`/`le` 约束写入 `generatedConfigDefaults.json` 的 `apiBounds`，使感知阈值（`perceptionDefaults.ts`）与表单校验边界保持跨语言 1:1 一致（由 `test_system_config_contract.py` 与 `test_perception_config_contract.py` 双重守卫）。

---

## 4. Provider 规格单一事实源（`config/specs/`）

| 域文件 | 规格类型 | 覆盖范围与核心分类维度 | 常用规范化 / 查询入口 |
| --- | --- | --- | --- |
| `config/specs/llm.py` | `LlmProviderSpec` | 13 个内置 LLM 服务商（`Deepseek`、`ChatGPT`、`Gemini`、`Claude`、`豆包`、`通义千问`、`硅基流动`、`智谱`、`ModelScope`、`Moonshot`、`OpenRouter`、`Groq`、`Ollama`）；含 `default_base_url`、`default_models`、`browser_cors`、推理参数剔除标记、`supports_flex_service_tier`、`price_table_prefixes`、`billing_url`、`balance_api` | `get_llm_provider_spec()` |
| `config/specs/tts.py` | `TtsProviderSpec` | 17 个 TTS 规格，按 `TtsTransportKind`（`managed_cloud`、`legacy_cloud`、`browser_cloud`、`local_server`、`optional_path_server`、`remote_server`、`local_legacy`）与 `TtsWorkPathMode`（`required`、`optional`、`unsupported`）分类，含 `TTS_PROVIDER_ALIASES`、`TTS_NONE_ALIASES`、`BUILTIN_TTS_SERVER_URLS` | `normalize_tts_provider_slug()`、`get_tts_provider_spec()`、`tts_provider_supports_work_path()` |
| `config/specs/asr.py` | `AsrProviderSpec` | 4 个内置 ASR 引擎（默认 `sherpa_onnx`、`vosk`、`faster_whisper`、`realtime_stt`）、`ASR_WHISPER_MODEL_PRESETS`、`ASR_COMPUTE_TYPES` | `normalize_asr_provider_slug()`、`asr_provider_supports_whisper_model()` |
| `config/specs/t2i.py` | `T2iProviderSpec` | 本地（`comfyui`、`stable diffusion`）与云端（`openai`、`gemini`、`siliconflow`、`doubao`、`minimax`）生图服务商及默认端点/模型 | `get_t2i_provider_spec()` |
| `config/specs/vision.py` | `VisionProviderSpec` | 7 个远端视觉服务商 + `VISION_NON_REMOTE_PROVIDERS = ("auto", "moondream")` | `is_remote_vision_provider()`、`get_vision_provider_spec()` |

### 变更操作规程

新增内置 Provider、添加历史别名迁移、调整默认 Base URL / 默认模型或能力谓词时，严格遵循以下步骤：

1. **只修改对应的 `config/specs/<domain>.py` 单一文件**（若新增了 i18n 展示标签键，同步补齐三语字典 `frontend/src/shared/i18n/messages/{zh_CN,en,ja}/`）。
2. 运行 `python -m config.specs.sync` 重新生成 `frontend/src/shared/config/generatedProviderSpecs.json`。
3. 运行验证：`python -m config.specs.sync --check`、后端相关测试与前端 `pnpm test`（其中 `providerSpecs.test.ts` 会在模块加载期校验所有引用到的 i18n key 是否存在）。
4. 若同步调整了 `ApiConfig` / `SystemConfig` / `RemoteAccessConfig` 字段或边界，执行 `python -m config.models.sync` 并运行 `python -m config.models.sync --check` 与 `test_system_config_contract.py` / `test_perception_config_contract.py`。

---

## 5. 配置注入与窄端口模式（`ConfigBackendPort` 与 `AppStores`）

```mermaid
flowchart TD
    Root["application/runtime/stores.py\nbuild_app_stores() 装配根"]
    Hub["core/storage/hub.py\nStorageHub + FileDocumentStore + SqliteEngine"]
    Backend["AppStoresConfigBackend\n实现 ConfigBackendPort"]
    Narrow["窄端口注入\nReadableDocument / CharacterCatalogPort / BackgroundCatalogPort"]
    Facade["config/config_manager.py\nConfigManager 兼容门面"]
    Consumers["application/ & ai/ 下游消费者"]

    Root --> Hub
    Hub --> Narrow --> Consumers
    Hub --> Backend
    Root -. "bind_backend(project_root, backend)" .-> Facade
    Facade --> Backend
```

- **新代码优先使用窄端口**：在 `application/` 与 `core/` 用例中，应直接接收 `ReadableDocument[ApiConfig]`、`DocumentStore[SystemConfig]`、`CharacterCatalogPort`、`BackgroundCatalogPort`、`EffectCatalogPort` 等 `sdk/adapters/storage.py` 协议端口，而非全局实例化 `ConfigManager`。
- **`ConfigManager` 的定位**：保留为按 `project_root` 绑定 `ConfigBackendPort` 的薄兼容门面（`_backends_by_root` 受 `_backends_lock` 保护）；仅在无 `AppStores` 绑定的独立脚本/单测场景下退回 `config/yaml_fallback.py`（通过 `sdk.host.file_io.durable_rename` 原子落盘）。
- **并发与崩溃安全**：角色与背景变更分别由 `CHARACTER_MUTATION_LOCK` 与 `BACKGROUND_MUTATION_LOCK` 串行化；修改角色立绘前缀目录时，通过 `config/character_ops/prefix_relocation.py` + `core/storage/prefix_relocation_journal.py` 执行两阶段日志重命名，启动期由 `recover_pending_prefix_relocations()` 自动恢复中断迁移。

---

## 6. 统一适配器注册体系（`core/adapters/` 与 `sdk/adapters/`）

### 6.1 `AdapterRegistry[T]` 与 `@builtin_adapter`

| 组件 | 路径 | 关键机制 |
| --- | --- | --- |
| `AdapterRegistry[T]` | `core/adapters/registry.py` | 线程安全（`RLock`）；将 `_builtin`、`_plugin`、`_compat_overrides` 严格分桶隔离；支持懒加载 `builtin_registrar`；`configure_plugins(..., allow_override_builtin=False)` 原子替换插件条目且默认阻止插件覆盖内置适配器；`create(key, filter_ctor_kwargs=True, **kwargs)` 自动调用 `filter_kwargs_for_ctor` 剔除目标构造函数不接受的冗余参数；`entries()` 按 `(order, key)` 稳定排序供 UI 消费；`as_mutable_mapping()` 提供旧 `Factory._adapters` 兼容视图。 |
| `AdapterRegistration[T]` | `core/adapters/registry.py` | 不可变注册记录，支持直接类引用或懒 `loader`（按需导入，降低启动与移动端导入开销）与冻结 `default_kwargs`。 |
| `@builtin_adapter` & `discover_builtin_adapters` | `core/adapters/discovery.py` | 无导入期全局副作用的装饰器（仅在类自身 `__dict__["__shinsekai_builtin_adapters__"]` 挂载元数据，不被子类继承）；`discover_builtin_adapters()` 使用 `pkgutil.iter_modules` 扫描模块、检测跨模块重复键并支持模块级 `register_builtin_adapters(registry)` 扩展钩子。 |

### 6.2 `sdk/adapters/` 跨层契约清单

| 契约文件 | 核心接口 / 贡献类型 | 消费者域 |
| --- | --- | --- |
| `sdk/adapters/storage.py` | `ManagedBackend`、`Migratable`、`Codec[T]`、`ReadableDocument`、`DocumentStore`、`ReadableCatalog`、`CatalogStore`、`UnitOfWork` | `core/storage/`、`application/runtime/stores.py` |
| `sdk/adapters/llm.py` & `llm_response.py` | `LLMAdapter`、`ChatResponse`、`ResponseDelta`、`ResponseCodec`、`ToolCallAccumulator`、`OpenAIResponseCodec`、`AnthropicResponseCodec` | `ai/llm/`、`plugin_system/` |
| `sdk/adapters/tts.py` | `TTSAdapter`（含 `supports_inline_voice_tags`、`supports_voice_instruction`、`two_step_emotion_cues`、`two_step_sprite_motion`） | `ai/tts/`、`application/chat/dialog_media/` |
| `sdk/adapters/asr.py` | `ASRAdapter`、`SyncPcmASRAdapter`、`OfflineASRAdapter`、`VoiceProsody` | `ai/asr/` |
| `sdk/adapters/t2i.py` | `T2IAdapter` | `ai/t2i/`、`application/chat/dialog_media/` |
| `sdk/adapters/vision.py` | `VisionAdapter`、`VisionFallbackContribution` | `ai/vision/`、`ai/perception/` |
| `sdk/adapters/memory.py` | `EmbeddingProvider`、`MemoryRepository`、`NoopMemoryRepository`、`StaticVectorStorePort`、`RetentionPolicy`、`RecallPlanner`、`MemoryExtractorPort` | `ai/memory/`、`core/vector_store/` |
| `sdk/adapters/session.py` | `ConversationSessionPort`、`TurnNode`、`CompactCheckpoint`、`TruncateReport`、`OutfitState` | `core/chat_history/`、`application/chat/` |
| `sdk/adapters/avatar.py` | `ModelAssetAdapter`、`ModelRuntimeInstaller`、`AvatarFormatContribution` | `core/media/avatar/` |
| `sdk/adapters/dialog_format.py` | `DialogOutputFormat`、`DialogStreamParser`、`DialogFormatContribution`（`json_v1` / `xml_v1` / `renpy_v1`） | `ai/llm/formats/`、`core/messaging/formats/` |
| `sdk/adapters/usage.py` | `UsageEvent`、`UsageSink`、`usage_feature`（`ContextVar`）、`report_usage` | `ai/llm/usage_metering.py`、`core/usage/`、`application/usage/` |

---

## 7. 必须复用的既有抽象 & 常见反模式（Do / Don't）

### 必须复用（Do）

- **Provider 查询与分类**：后端使用 `config/specs/` 与 `config/providers/`；前端统一通过 `frontend/src/shared/config/providerSpecs.ts` 的谓词函数（如 `isCloudTtsSlug`、`isManagedCloudTtsSlug`、`isRemoteVisionProviderSlug`、`llmProviderSupportsFlexFromSpec`）。
- **持久化默认值与边界**：前端通过 `frontend/src/shared/config/configDefaults.ts`（`DEFAULT_API_CONFIG`、`DEFAULT_SYSTEM_CONFIG`、`API_CONFIG_BOUNDS`）与 `perceptionDefaults.ts` 消费生成产物。
- **适配器注册**：所有可插拔能力工厂统一基于 `core/adapters/registry.py:AdapterRegistry` + `@builtin_adapter` + `discover_builtin_adapters()` 构建。
- **构造参数安全过滤**：动态合并 `extra_configs` 实例化适配器时，复用 `config/providers/extra_kwargs.py:filter_kwargs_for_ctor()`。
- **实体并发变更**：修改角色或背景数据时复用 `config/character_ops/` 与 `config/background_ops/`（或对应的 `application/` Use Case）。

### 常见反模式（Don't）

- **不要**手工编辑 `generatedProviderSpecs.json`、`generatedConfigTypes.ts` 或 `generatedConfigDefaults.json`。
- **不要**在 `frontend/src/features/`、`shared/platform/standalone/`、`ai/` 或 `application/` 中手写 `provider in ("siliconflow", "doubao", ...)` 之类的第二份分类判断或默认 URL 映射表。
- **不要**在 `config/` 中直接导入 `core/`、`ai/`、`application/`、`yaml` 业务落盘或把文件写死到旧路径 `config/schema.py`。
- **不要**在 `sdk/adapters/llm_response.py` 中导入供应商 SDK（`openai`、`anthropic`、`google.genai`），以保持 `sdk/` 轻量化并满足 `test_llm_boundaries.py`。
- **不要**通过全局字典随意注册适配器覆盖内置实现；插件注册必须经 `AdapterRegistry.configure_plugins()` 走独立插件桶。

---

## 8. 相关文档

- [全局系统架构总览](SYSTEM_ARCHITECTURE_OVERVIEW_zh-CN.md)
- [统一存储架构规范](STORAGE_ARCHITECTURE_PLAN_zh-CN.md)
- [前端与跨端 Platform Adapter 架构](FRONTEND_ARCHITECTURE_zh-CN.md)
- [项目结构与依赖边界](../PROJECT_STRUCTURE.md)
