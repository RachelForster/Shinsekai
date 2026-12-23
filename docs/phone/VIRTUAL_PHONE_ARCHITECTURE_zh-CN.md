# Shinsekai AI 虚拟手机（Virtual Phone OS）架构设计

> **状态**：设计评审中（RFC / 待分期实施）
> **拟定源码目录**：`sdk/phone/`、`sdk/register/phone.py`、`core/storage/migrations/phone_migration.py`、`core/storage/stores/phone_{models,store}.py`、`config/models/llm_routing.py`、`config/models/system_settings.py`、`application/phone/`、`ai/tools/phone_tools.py`、`ai/llm/template/catalog/{zh_CN,en,ja}/session/phone.yaml`、`plugin_system/host/service.py`、`frontend_bridge_core/{routes/phone_routes.py,plugin_auth.py,plugin_sdk_assets.py}`、`frontend/src/{entities/phone/,features/virtual-phone/,shared/platform/slices/phone*}`
> **单一事实源（SSOT）**：
> - 事件 / Intent / App / 权限与流 DTO 契约：`sdk/phone/`（拟定）
> - SQLite 主库表结构与迁移：`core/storage/migrations/main_db.py`（`MAIN_DB_MIGRATIONS`）+ `core/storage/migrations/phone_migration.py`（拟定）
> - LLM 功能路由与预算开关：`config/models/llm_routing.py`、`config/models/system_settings.py`（改动后执行 `python -m config.models.sync`）
> - 三语提示词：`ai/llm/template/catalog/{zh_CN,en,ja}/session/phone.yaml`（拟定，改动后执行 `python -m ai.llm.template.sync_standalone`）
> **拟定守卫测试**：`test/unit/architecture/test_import_boundaries.py`、`test/unit/architecture/test_mobile_boundary.py`、`test/unit/architecture/test_i18n_boundaries.py`、`test/unit/ai/llm/template/test_catalog_integrity.py`、`test/unit/sdk/test_phone_contracts.py`、`test/unit/core/storage/test_phone_store.py`、`test/unit/application/phone/`、`frontend/src/test/entities/config/llmRoutingSchema.test.ts`、`frontend/src/test/features/virtual-phone/`、`frontend/src/test/architecture/i18nHardcodeBoundary.test.ts`
> **关联模块**：即时通信（PR `#661`，独立 `im_threads` / `im_messages`）作为首个原生手机 App `shinsekai.im` 接入。

---

## 1. 目标、核心设计决策与非目标（Non-goals）

Shinsekai 希望提供一个面向角色扮演与第三方插件扩展的轻量 **AI 虚拟手机操作系统（Virtual Phone OS）**：玩家可以在与新世界主题一致的手机壳中收发消息、刷动态、管理相册与备忘录、分享卡片并查看通知；角色和第三方插件则通过统一的 **Event Bus（因果事件总线）** 与 **双模式 Intent 路由器** 形成可控的涌现互动。

### 1.1 已锁定的核心设计决策

| 维度 | 最终决策 |
| --- | --- |
| **系统落位** | Shinsekai 内置一等子系统（`sdk/phone/`、`core/storage/migrations/phone_migration.py`、`core/storage/stores/phone_*`、`application/phone/`、`frontend/src/features/virtual-phone/`），不作为外部仓库或纯插件拼接 |
| **设备归属模型** | **多设备模型（按 `device_id` 隔离）**：MVP 默认展示玩家主手机（`device_id = "player"`），角色通过虚拟云端/网络互动，底层保留每角色独立虚拟设备与私密内容查看扩展能力 |
| **事件传播机制** | **分层双通道总线**：App / 插件实时确定性响应 + 角色 LLM 受规则 / 冷却 / `max_hops` / 预算门控异步唤醒 + 低优先级事件汇总为 `[Shinsekai:phone]` 上下文摘要 |
| **Intent & Share** | **双模式 Intent（UI 路由 + `headless` 后台静默执行）+ 可恢复 `phone_pending_intents` 结果回调**；支持 `ACTION_SEND` / `VIEW` / `PICK` / `CALL` / `COMPOSE` / `NOTIFY` 与统一 Share Sheet |
| **插件接入与安全** | **Python SDK（`sdk/register/phone.py`）+ iframe `postMessage` Bridge（`window.ShinsekaiPhone`）双端接入**；沿用 `shp1.` HMAC 作用域令牌与 Tier 1 / Tier 2 分级权限开关 |
| **前端 UI 形态** | **双形态共享 `<PhoneShell />`**：主导航独立「虚拟手机」页（宽屏可旁挂实时 Event / Intent 监视器）+ 舞台聊天页随时可呼出的悬浮手机抽屉 |
| **MVP 首批内置 App** | **复用现有 IM**（保留原聊天管理入口，同时作为原生 App `shinsekai.im`）+ **朋友圈动态（`shinsekai.moments`）** + **相册（`shinsekai.gallery`）** + **备忘录（`shinsekai.notes`）**，全部走同一套 `PhoneAppContribution` 契约 |
| **与舞台 / IM / 记忆打通** | **双向打通**：`phone_event` 接入 `LLM_FEATURES` 路由与 `usage_feature("phone_event")` 计量 + `SystemConfig` 预算开关 + 舞台/IM 注入 `[Shinsekai:phone]` 摘要与手机行动工具 + 高价值动态/备忘写入 `MEMORY_MODE_SHARED` |
| **多端边界** | Desktop / Web Bridge / LAN & P2P 完整运行 + Browser Preview 完整可交互；Android 内嵌 Python 仅跑内置 App（遵守 `is_mobile()` 跳过桌面插件）；Standalone / Toy 仅预留平台接口 stub |

### 1.2 非目标（Non-goals）

- **不模拟真实 Android OS / APK 运行时**：不引入 QEMU、容器化安卓系统或原生 APK 加载器，所有虚拟 App 均为 React 组件或受沙箱隔离的插件 iframe。
- **不做像素级 GUI 点击 Agent**：角色不通过截屏识别坐标操作手机；每个 App 向 AI 暴露极简语义摘要（State Snapshot）与声明式结构化动作（`PhoneActionSpec`）。
- **不允许无边界的 LLM 连锁循环**：事件传播严格受跳数上限、窗口去重、冷却、单链扇出与每小时预算保护，不允许两个角色无限互赞/互发消息消耗 Token。
- **不直接读写 `data/` 散落文件，也不绕过 `MAIN_DB_MIGRATIONS`**：全部 11 张手机表经 `MAIN_DB_MIGRATIONS` 纳入 `data/shinsekai.db` 的权威 `PRAGMA user_version` 版本控制；图片等媒体资产复用既有 `StorageLayout` 与 `BridgeResourceUrls.media_url()`。
- **不破坏移动端与 Standalone 边界**：Android 内嵌 Python 按 `sdk.desktop_only.is_mobile()` 跳过第三方桌面插件；Standalone / Toy 第一期不实现离线事件总线内核。

---

## 2. 现有代码库接入依据与复用映射

动手编码前需严格遵循 [AGENTS.md](../../AGENTS.md)、[SYSTEM_ARCHITECTURE_OVERVIEW_zh-CN.md](../architecture/SYSTEM_ARCHITECTURE_OVERVIEW_zh-CN.md) 与 [CONTRIBUTING.md](../../CONTRIBUTING.md)，直接复用下列既有设施，避免重复造轮子：

| 现有位置 | 既有能力 | 虚拟手机接入方式与约束 |
| --- | --- | --- |
| [sdk/register/registry.py](../../sdk/register/registry.py) | `PluginCapabilityRegistry` 多 Mixin 能力注册 | 新增 `_PhoneRegistrationMixin`（`sdk/register/phone.py`），供内置 App 与第三方插件共用同一套声明式注册入口 |
| [sdk/ui_extensions.py](../../sdk/ui_extensions.py) | 插件 UI 扩展点与图标/多语校验 | 复用 `PLUGIN_UI_ICONS` 与本地化校验规则，定义 `PhoneAppContribution` 的图标与标题契约 |
| [plugin_system/host/service.py](../../plugin_system/host/service.py) | `PluginRuntimeBindings` 依赖反转与生命周期管理 | 收集插件注册的 PhoneApp、事件订阅与 Intent Handler，通过注入回调绑定到 `application/phone/`（不反向导入 `ai` / `application`） |
| [frontend_bridge_core/plugin_auth.py](../../frontend_bridge_core/plugin_auth.py) | 域分离 HMAC 作用域令牌 `shp1.` 与路由白名单 | 扩展 `is_plugin_route_allowed()` 放行本插件专属 `/api/plugins/{id}/phone/*` 路径，继续拦截跨插件与宿主机敏感路由 |
| [frontend_bridge_core/plugin_sdk_assets.py](../../frontend_bridge_core/plugin_sdk_assets.py) | 插件 iframe 注入主题 CSS 与 `host-bridge.js` | 新增 `window.ShinsekaiPhone` API 客户端，经 `postMessage` 与宿主 `<PhoneShell />` 通信 |
| [frontend/src/shared/plugin/PluginIframeHost.tsx](../../frontend/src/shared/plugin/PluginIframeHost.tsx) | 宿主侧插件 iframe 加载与主题同步 | 承载第三方插件虚拟 App 的前端画面，并增加严格 `origin` + `pluginId` 校验的 Phone 消息桥接 |
| [core/storage/migrations/main_db.py](../../core/storage/migrations/main_db.py) | `MAIN_DB_MIGRATIONS` 与 `PRAGMA user_version` 主库版本管理 | 将 11 张 Phone 表与索引以新版本 `SqliteMigration` 顺序追加至 `MAIN_DB_MIGRATIONS`（DDL 拆至 `phone_migration.py`，对齐 `self_persona_migration.py`） |
| [core/storage/sqlite_engine.py](../../core/storage/sqlite_engine.py) | 统一 SQLite 引擎（WAL、嵌套事务、超时控制） | 承载 `SqlitePhoneStore` 的仓储读写，保证事件追加、去重窗口更新与 pending intent CAS 的事务原子性 |
| [application/runtime/stores.py](../../application/runtime/stores.py) | `AppStores` 统一装配根与生命周期管理 | 注册 `phones: SqlitePhoneStore`，仅负责仓储访问，表结构统一由 `main_db` 的 `MAIN_DB_MIGRATIONS` 执行 |
| [config/models/llm_routing.py](../../config/models/llm_routing.py) | `LLM_FEATURES` / `LLM_TIERS` / `LLM_FEATURES_ADDED_LATER` 路由 SSOT | 注册 `phone_event` 并默认归入 `tier_save`（省），再经 `config.models.sync` 同步 |
| [config/providers/llm_features.py](../../config/providers/llm_features.py) | 根据 feature ID 解析具体副模型或主模型 | `CharacterReactor` 通过该解析器选择 `phone_event` 实际调用的 LLM 适配器 |
| [config/models/system_settings.py](../../config/models/system_settings.py) | `SystemConfig` 配置单一事实源 | 组合 `PhoneEventSettings` 字段（总开关、跳数、扇出上限、小时预算、冷却窗口），经 `config.models.sync` 同步 |
| [frontend/src/entities/config/llmRoutingSchema.ts](../../frontend/src/entities/config/llmRoutingSchema.ts) | `LLM_ROUTED_FEATURES` 前端路由标签镜像 | 新增 `phone_event` 三语标题与描述，受 [llmRoutingSchema.test.ts](../../frontend/src/test/entities/config/llmRoutingSchema.test.ts) 强校验与后端一致 |
| [frontend_bridge_core/routes/discovery.py](../../frontend_bridge_core/routes/discovery.py) | Bridge 路由自动发现机制 | 新增自发现模块 `frontend_bridge_core/routes/phone_routes.py` 导出 `ROUTES` / `PHONE_ROUTES`，免改集中路由表 |
| [ai/llm/template/session/context_blocks.py](../../ai/llm/template/session/context_blocks.py) | ASCII 哨兵头上下文注入块 | 新增 `[Shinsekai:phone]` 上下文摘要块；全部提示词正文放入 `ai/llm/template/catalog/{zh_CN,en,ja}/session/phone.yaml` |
| [ai/memory/operations.py](../../ai/memory/operations.py) | 共享记忆（`MEMORY_MODE_SHARED`）写入与召回 | 将高价值动态/备忘录通过既有 `memory_remember` 写入跨存档共享记忆 |
| [sdk/adapters/usage.py](../../sdk/adapters/usage.py) | `usage_feature(...)` 计费与用量归因上下文 | 与路由共用同一 feature ID：`with usage_feature("phone_event"):` 仅负责用量计量标签 |
| [sdk/desktop_only.py](../../sdk/desktop_only.py) | `is_mobile()` 桌面/移动端能力边界 | Android 内嵌 Python 正常加载内置 4 个手机 App，自动跳过第三方桌面插件 Phone 贡献 |
| [CONTRIBUTING.md](../../CONTRIBUTING.md) | 自发现扩展点规范 | 复用自发现 LLM 工具（`ai/tools/phone_tools.py` 的 `@tool`）与 `RuntimeSlot[T]`（不在 `application/runtime/context.py` 堆积新字段） |

---

## 3. 全局分层拓扑与模块归位（DAG）

严格遵循 [AGENTS.md](../../AGENTS.md) 固定依赖方向 `frontend -> frontend_bridge_core -> application -> {ai, plugin_system, core, config} -> sdk`，并保证所有新增源码文件 `<= 500` 行；`application/phone/` 中禁止出现 `service.py`、`manager.py`、`helpers.py`、`utils.py` 等泛化命名。

```mermaid
flowchart TD
    FE["frontend/src/features/virtual-phone/\nPhoneShell (工作台页 + 舞台悬浮抽屉)\nLauncher / ShareSheet / NotificationShade / Inspector\n内置 App (IM / Moments / Gallery / Notes) + PluginIframeHost"]
    BR["frontend_bridge_core/\nroutes/phone_routes.py (SSE + REST)\nplugin_auth.py (shp1. 路由白名单)\nplugin_sdk_assets.py (window.ShinsekaiPhone)"]
    APP["application/phone/\nevent_bus.py / propagation_guard.py / intent_router.py\npermissions.py / character_reactor.py / stage_bridge.py\nbuiltin_apps/ (im / moments / gallery / notes)"]
    PS["plugin_system/host/service.py\n收集插件 PhoneApp / EventSub / IntentHandler"]
    CFG["config/models/\nllm_routing.py (phone_event) + system_settings.py (PhoneEventSettings)"]
    ST["core/storage/\nmigrations/phone_migration.py (MAIN_DB_MIGRATIONS)\nstores/phone_models.py + phone_store.py"]
    SDK["sdk/phone/ + sdk/register/phone.py\nPhoneEventInput / PhoneEventRecord / PhoneStreamFrame\nPhoneIntent / IntentFilter / PhoneAppContribution"]

    FE --> BR
    BR --> APP
    APP --> PS
    APP --> CFG
    APP --> ST
    APP --> SDK
    PS --> SDK
    ST --> SDK
```

### 拟定模块清单

| 层级 | 拟定路径 | 单一职责 |
| --- | --- | --- |
| `sdk/` | `sdk/phone/{events,intents,stream,apps,permissions}.py` | 纯契约 dataclass、`PhoneEventInput` / `PhoneEventRecord` / `PhoneStreamFrame`、URI 解析与权限标识定义（零宿主实现依赖） |
| `sdk/` | `sdk/register/phone.py` | `_PhoneRegistrationMixin`，暴露 `register_phone_app` / `event_listener` / `intent_handler` |
| `config/` | `config/models/llm_routing.py`、`config/models/system_settings.py`（增量） | `phone_event` 路由特征定义与 `PhoneEventSettings` 开关/预算 SSOT |
| `core/` | `core/storage/migrations/phone_migration.py`、`core/storage/migrations/main_db.py`（追加） | 11 张 Phone 表与索引的版本化 `SqliteMigration` |
| `core/` | `core/storage/stores/phone_models.py`、`phone_store.py` | 纯仓储模型映射与原子读写（含去重窗口检查、pending intent CAS、游标查询） |
| `ai/` | `ai/tools/phone_tools.py`、`ai/llm/template/catalog/{zh_CN,en,ja}/session/phone.yaml` | 角色侧自发现 `@tool` 手机行动工具与三语事件/摘要提示词 |
| `plugin_system/` | `plugin_system/host/service.py`（最小增量） | 收集并暴露插件注册的 Phone 贡献，通过 `PluginRuntimeBindings` 注入宿主 |
| `application/` | `application/phone/{event_bus,propagation_guard,intent_router,permissions,character_reactor,stage_bridge,app_registry}.py` | 事件总线、root `correlation_id` 归一化、四道防循环护栏、双模式 Intent 分发、分级权限检查、异步角色响应编排、舞台/记忆双向桥接 |
| `application/` | `application/phone/builtin_apps/{im_app,moments_app,gallery_app,notes_app}.py` | 4 个首批内置 App 的 `PhoneAppContribution` 注册、摘要生成与 Handler |
| `frontend_bridge_core/` | `routes/phone_routes.py`（增量扩展 `plugin_auth.py`、`plugin_sdk_assets.py`） | HTTP REST（snapshot / events / intents / complete）+ SSE `/api/phone/stream`、插件 scoped KV/Intent/Event 路由、iframe Bridge JS 注入 |
| `frontend/` | `src/shared/platform/slices/phone{Types,HttpPlatform,PreviewPlatform,StandaloneStub}.ts`、`src/entities/phone/` | 跨端平台端口、Browser Preview 内存版内核、React Query 仓储封装 |
| `frontend/` | `src/features/virtual-phone/`（含 `components/`、`apps/`、`inspector/`） | 共享 `<PhoneShell />`、桌面网格、通知中心、Share Sheet、`ACTION_PICK` 顶栏、Event/Intent Inspector 与 4 个内置 App 视图 |

---

## 4. 多设备数据模型与版本化迁移（`data/shinsekai.db`）

遵循 [STORAGE_ARCHITECTURE_PLAN_zh-CN.md](../architecture/STORAGE_ARCHITECTURE_PLAN_zh-CN.md) 与 [AGENTS.md](../../AGENTS.md) 约束：**所有主库表结构与索引变更统一追加到 [core/storage/migrations/main_db.py](../../core/storage/migrations/main_db.py) 的 `MAIN_DB_MIGRATIONS`**（DDL 实现拆至独立模块 `core/storage/migrations/phone_migration.py`，与 `self_persona_migration.py` 风格一致）。`SqliteEngine` 的 `PRAGMA user_version` 是 `data/shinsekai.db` 的唯一权威 schema 版本；`SqlitePhoneStore` 仅负责仓储读写，**不维护第二套独立建表或升级路径**。

共新增 **11 张表**，所有设备维度数据表均携带 `device_id`：

| # | 表名 | 核心字段 | 索引与约束 | 用途 |
| --- | --- | --- | --- | --- |
| 1 | `phone_devices` | `device_id` (PK), `owner_type` (`player` / `character`), `owner_id`, `display_name`, `wallpaper`, `dnd_enabled`, `settings_json`, `updated_at` | `UNIQUE(owner_type, owner_id)` | 多设备元数据（迁移期默认初始化 `device_id = "player"`） |
| 2 | `phone_events` | `seq` (PK AUTOINCREMENT), `event_id` (UNIQUE), `device_id`, `topic`, `actor_type`, `actor_id`, `source_app`, `payload_json`, `causation_id`, `correlation_id` (NOT NULL, 非空 CHECK), `hop_count`, `dedup_key`, `suppressed_reason`, `created_at` | `(device_id, seq)`, `(topic, created_at)`, `(correlation_id)`, `(device_id, dedup_key)`（**非唯一索引**，仅作诊断查询） | 持久化有序事件日志、SSE/轮询游标回放、Inspector 因果传播树与拦截审计记录 |
| 3 | `phone_notifications` | `notification_id` (PK), `device_id`, `app_id`, `title`, `body`, `icon`, `intent_json`, `event_id`, `is_read`, `is_dismissed`, `created_at` | `(device_id, is_dismissed, created_at DESC)` | 通知中心、未读角标计数、点击跳转 Deep Link Intent |
| 4 | `phone_app_permissions` | `device_id`, `app_id`, `permission`, `granted`, `updated_at` | `PRIMARY KEY (device_id, app_id, permission)` | 插件与内置 App 的 Tier 2 敏感权限授权状态 |
| 5 | `phone_app_kv` | `device_id`, `app_id`, `namespace`, `key`, `value_json`, `updated_at` | `PRIMARY KEY (device_id, app_id, namespace, key)` | 为第三方插件 App 提供沙箱隔离的 KV 持久化（替代散落文件 I/O） |
| 6 | `phone_moments` | `post_id` (PK), `author_type`, `author_id`, `text`, `media_json`, `shared_card_json`, `visibility`, `created_at` | `(created_at DESC)` | 朋友圈/动态（全局虚拟云端动态流，支持图文与跨 App 分享卡片） |
| 7 | `phone_moment_reactions` | `reaction_id` (PK), `post_id` (FK ON DELETE CASCADE), `actor_type`, `actor_id`, `kind` (`like` / `comment`), `content`, `reply_to_id`, `created_at` | `(post_id, created_at)` | 动态点赞与角色/玩家评论 |
| 8 | `phone_gallery_items` | `item_id` (PK), `device_id`, `media_path`, `mime_type`, `source_app`, `caption`, `tags_json`, `created_at` | `(device_id, created_at DESC)` | 虚拟相册（归档 T2I、截屏、IM 图片、插件生图） |
| 9 | `phone_notes` | `note_id` (PK), `device_id`, `owner_id`, `title`, `body`, `tags_json`, `visibility` (`shared` / `private`), `updated_at` | `(device_id, updated_at DESC)` | 备忘录/日记（支持后续按关系好感度解锁查看角色私密笔记） |
| 10 | `phone_event_dedup` | `device_id`, `topic`, `dedup_key`, `first_event_id`, `last_event_id`, `expires_at`, `suppressed_count`, `updated_at` | `PRIMARY KEY (device_id, topic, dedup_key)`, `INDEX (expires_at)` | 按设备与主题隔离、带 TTL 过期机制的短窗口去重状态表 |
| 11 | `phone_pending_intents` | `request_id` (PK), `device_id`, `action`, `caller_app_id`, `caller_plugin_id`, `target_app_id`, `target_plugin_id`, `intent_json`, `status` (`pending` / `completed` / `cancelled` / `expired`), `result_json`, `created_at`, `expires_at`, `completed_at` | `(device_id, status, expires_at)`, `(caller_app_id, status)` | `ACTION_PICK` 等异步回调 Intent 的持久化权威状态、所有者鉴权与幂等完成记录 |

### 多设备扩展预留
- 后续若开放「查看角色手机」，只需按 `owner_type = "character"`、`owner_id = <character_id>` 创建对应 `device_id`（例如 `char:<id>`），并结合 `phone.device.peek_character` 权限与关系/好感度门控切换 `<PhoneShell deviceId={...} />`，无需重构表结构或 Event Bus。

---

## 5. SDK 公共契约与注册体系（`sdk/phone/` + `sdk/register/phone.py`）

### 5.1 核心数据契约

为防止发布端省略 `correlation_id` 导致无关根事件混入同一扇出计数域，契约显式区分**发布输入 `PhoneEventInput`** 与**持久化权威投影 `PhoneEventRecord`**：

```python
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any, Literal

ActorType = Literal["player", "character", "app", "system"]
ExecutionMode = Literal["ui", "headless"]
PendingIntentStatus = Literal["pending", "completed", "cancelled", "expired"]

ACTION_SEND = "shinsekai.intent.action.SEND"
ACTION_VIEW = "shinsekai.intent.action.VIEW"
ACTION_PICK = "shinsekai.intent.action.PICK"
ACTION_CALL = "shinsekai.intent.action.CALL"
ACTION_COMPOSE = "shinsekai.intent.action.COMPOSE"
ACTION_NOTIFY = "shinsekai.intent.action.NOTIFY"

@dataclass(frozen=True)
class PhoneEventInput:
    """Producer-supplied event payload before EventBus assigns seq and correlation_id."""

    device_id: str
    topic: str  # 规范: <domain>.<verb>，例如 social.post_created
    actor_type: ActorType
    actor_id: str
    source_app: str
    payload: Mapping[str, Any] = field(default_factory=dict)
    event_id: str | None = None
    causation_id: str | None = None
    correlation_id: str | None = None
    dedup_key: str | None = None
    dedup_window_sec: float = 0.0  # > 0 时启用 phone_event_dedup 短窗口去重

@dataclass(frozen=True)
class PhoneEventRecord:
    """Canonical persisted event returned by EventBus, queries, and stream frames."""

    seq: int
    event_id: str
    device_id: str
    topic: str
    actor_type: ActorType
    actor_id: str
    source_app: str
    payload: Mapping[str, Any]
    correlation_id: str
    hop_count: int
    created_at: float
    causation_id: str | None = None
    dedup_key: str | None = None
    suppressed_reason: str | None = None

    def __post_init__(self) -> None:
        if not self.event_id.strip():
            raise ValueError("PhoneEventRecord.event_id must be non-empty")
        if not self.correlation_id.strip():
            raise ValueError("PhoneEventRecord.correlation_id must be non-empty")

@dataclass(frozen=True)
class PhoneIntent:
    action: str
    source_app: str
    device_id: str = "player"
    target_app: str | None = None
    uri: str | None = None  # 例如 shinsekai://im/thread/im_123
    mime_type: str | None = None  # 例如 text/plain, image/*, application/x-shinsekai-card
    extras: Mapping[str, Any] = field(default_factory=dict)
    execution_mode: ExecutionMode = "ui"
    request_id: str | None = None  # 非空时写入 phone_pending_intents 等待回调

@dataclass(frozen=True)
class IntentFilter:
    actions: tuple[str, ...]
    mime_types: tuple[str, ...] = ()
    uri_schemes: tuple[str, ...] = ()
    priority: int = 0
    supports_headless: bool = False
    label_key: str = ""

@dataclass(frozen=True)
class IntentResult:
    status: Literal["ok", "cancelled", "denied", "error"]
    data: Mapping[str, Any] = field(default_factory=dict)
    error_code: str | None = None

@dataclass(frozen=True)
class PhonePendingIntentRecord:
    request_id: str
    device_id: str
    action: str
    caller_app_id: str
    caller_plugin_id: str | None
    target_app_id: str
    target_plugin_id: str | None
    intent: PhoneIntent
    status: PendingIntentStatus
    created_at: float
    expires_at: float
    result: IntentResult | None = None
    completed_at: float | None = None

@dataclass(frozen=True)
class PhoneActionSpec:
    name: str
    description_key: str
    parameters_schema: Mapping[str, Any]
    required_permissions: tuple[str, ...] = ()

@dataclass(frozen=True)
class PhoneAppContribution:
    app_id: str  # 内置: shinsekai.*；插件强制前缀: plugin.<plugin_id>.*
    title_key: str
    icon: str
    plugin_id: str | None = None
    accent_color: str | None = None
    frontend_url: str | None = None
    builtin_component: str | None = None
    intent_filters: tuple[IntentFilter, ...] = ()
    subscribed_topics: tuple[str, ...] = ()  # 支持前缀通配，如 social.*
    requested_permissions: tuple[str, ...] = ()
    ai_actions: tuple[PhoneActionSpec, ...] = ()
    state_summarizer: Callable[[str], Mapping[str, Any]] | None = None
```

### 5.2 标准事件命名与 `shinsekai://` URI 规范

- **事件 Topic 规范（`<domain>.<verb>`）**：
  - `phone.screen_opened` / `phone.screen_closed`（舞台悬浮抽屉展开/收起）
  - `im.message_sent` / `im.call_ended`（由 `shinsekai.im` 适配层发布）
  - `social.post_created` / `social.reaction_added` / `social.comment_added`
  - `photo.captured`（承接 T2I 生图、区域截屏、IM 收图与插件生图）
  - `notes.updated`
  - `intent.dispatched` / `intent.completed`
  - 插件自定义事件强制限定前缀 `plugin.<plugin_id>.*`
- **URI Scheme 规范**：
  - `shinsekai://im/thread/<thread_id>`
  - `shinsekai://moments/post/<post_id>`
  - `shinsekai://gallery/item/<item_id>`
  - `shinsekai://notes/note/<note_id>`
  - `shinsekai://plugin/<plugin_id>/<app_id>/<path>`

### 5.3 Python 插件注册接口（`sdk/register/phone.py`）

```python
register.register_phone_app(contribution: PhoneAppContribution)
register.register_phone_event_listener(
    app_id: str,
    topics: Sequence[str],
    handler: Callable[[PhoneEventRecord], None],
)
register.register_phone_intent_handler(
    app_id: str,
    handler: Callable[[PhoneIntent], IntentResult],
)
```

---

## 6. Event Bus 因果传播与防循环 / 成本护栏

```mermaid
sequenceDiagram
    participant Src as "玩家 / 角色 / 插件"
    participant Bus as "EventBus (event_bus.py)"
    participant DB as "SqlitePhoneStore (事务)"
    participant Guard as "PropagationGuard"
    participant Det as "确定性监听器 (App / 插件 / 通知 / SSE)"
    participant AI as "CharacterReactor (异步 LLM)"

    Src->>Bus: publish(PhoneEventInput)
    Bus->>DB: "1. 分配 event_id + 归一化 correlation_id / hop_count"
    Bus->>DB: "2. 事务内校验 phone_event_dedup 窗口并写入 phone_events (获 seq)"
    alt "命中去重窗口 (expires_at > now)"
        DB-->>Bus: "返回 suppressed_reason=deduplicated 审计记录"
        Bus-->>Det: "仅推送审计帧给 Inspector (跳过业务副作用与 LLM)"
    else "正常事件 (suppressed_reason=NULL)"
        Bus-->>Det: "3. 投递至订阅 App、通知生成与 SSE/轮询流"
        Bus->>Guard: "4. 评估是否触发角色 LLM 响应"
        alt "放行 (未超 max_hops / 未冷却 / 未超预算 / 非免打扰)"
            Guard-->>AI: "按 llm_features(phone_event) 路由并包裹 usage_feature(phone_event)"
            AI->>AI: "读取受影响 App 摘要 + 共享记忆 -> 产出结构化行动"
            AI->>Bus: "发布子事件 (causation_id=parent.event_id, hop_count+1)"
        else "拦截或降级"
            Guard->>DB: "写入 suppressed_reason 审计记录供 Inspector 与摘要折叠"
        end
    end
```

### 6.1 根事件关联 ID 归一化规则（`EventBus.publish()`）

在任何持久化与护栏计数执行前，`EventBus.publish()` 在同一路径内原子完成身份与因果链归一化：
1. 生成 `event_id = (input.event_id or "").strip() or f"pe_{uuid4().hex}"`。
2. **子事件**（`input.causation_id` 非空）：在同 `device_id` 下查找父事件 `parent`；继承 `correlation_id = parent.correlation_id`、`hop_count = parent.hop_count + 1`（若父事件不存在则拒绝或按系统异常记录，禁止伪造空链）。
3. **根事件**（`input.causation_id is None`）：原子分配 `correlation_id = (input.correlation_id or "").strip() or event_id`，并将 `hop_count` 固定设为 `0`。
4. **守卫闭锁（Fail-closed）**：数据库层对 `phone_events.correlation_id` 施加非空 `CHECK`，`PhoneEventRecord.__post_init__` 与 `PropagationGuard` 均拒绝空 `correlation_id` 进入扇出计数域，杜绝无关根事件共享同一空计数链。

### 6.2 四道硬护栏（`application/phone/propagation_guard.py`）

1. **因果跳数上限（`phone_event_max_hops`，默认 `3`，可配置 `1..5`）**：根事件 `hop_count = 0`；子事件逐级 `+1`；达到上限后仅执行确定性监听器（更新 UI / 通知 / 相册等），**严禁继续唤醒 LLM**。
2. **设备与时间窗口隔离的去重机制（`phone_event_dedup`）**：
   - 仅当 `dedup_key` 非空且 `dedup_window_sec > 0` 时启用；作用域严格限定为 `(device_id, topic, dedup_key)`，避免不同设备或过期后重试发生误冲突。
   - **单事务发布语义**：
     - 查无记录或 `expires_at <= now`：upsert 写入 `expires_at = now + dedup_window_sec`、`first_event_id = event_id`、`last_event_id = event_id`、`suppressed_count = 0`，随后插入正常 `phone_events` 行（`suppressed_reason = NULL`），并照常派发确定性监听器与 `PropagationGuard`。
     - 命中未过期记录（`expires_at > now`）：将 `suppressed_count += 1`、`last_event_id = event_id`，并在 `phone_events` 中写入一条独立的审计记录（`suppressed_reason = "deduplicated"`、`causation_id = existing.first_event_id`）供 Event Inspector 展示，**跳过确定性业务副作用与角色 LLM 唤醒**。
   - 定期按 `idx_phone_event_dedup_expires` 清理过期条目，保持表体积有界。
3. **冷却与单链扇出闸门**：
   - 每位角色对同一 `(device_id, topic)` 维护独立冷却窗口（由 `phone_event_cooldown_sec` 控制，默认 `60s`；`im.*` 默认跳过后台二次唤醒，避免与 IM 自有回复逻辑冲突）；
   - 单条非空 `correlation_id` 限制最多触发的角色 LLM 响应总数（`phone_event_max_chain_reactions`，默认 `4`，范围 `1..12`）；多角色场景按关系亲密度 / 提及关系挑选 `1..2` 位最相关角色响应，避免全员刷屏。
4. **LLM 路由 SSOT、预算开关与用量计量**：
   - **`phone_event` 接入现有 LLM 路由 SSOT**（`usage_feature()` 仅写入用量计量 ContextVar，不参与选模；若不注册路由 feature，后台事件会静默回退主对话模型）：
     1. 在 [config/models/llm_routing.py](../../config/models/llm_routing.py) 的 `LLM_FEATURES` 新增 `LlmFeatureSpec("phone_event", "background virtual-phone event reactions", inherits_main_flex=True)`，纳入 `LLM_TIERS` 的 `"tier_save"`（省）默认档位，并追加到 `LLM_FEATURES_ADDED_LATER`（使已保存旧配置的用户一次性自动归入省钱档位）。
     2. 在 [frontend/src/entities/config/llmRoutingSchema.ts](../../frontend/src/entities/config/llmRoutingSchema.ts) 的 `LLM_ROUTED_FEATURES` 镜像登记 `phone_event`，并在三语词典补充 `api.schema.llmRouting.phoneEventTitle` / `phoneEventDesc`（由 [llmRoutingSchema.test.ts](../../frontend/src/test/entities/config/llmRoutingSchema.test.ts) 强校验前后端一致性）。
     3. 运行 `python -m config.models.sync` 更新生成产物。
     4. `CharacterReactor` 同时通过 [config/providers/llm_features.py](../../config/providers/llm_features.py) 解析 `"phone_event"` 对应模型，并在调用期包裹 `with usage_feature("phone_event"):`，确保**模型路由与账单归因严格使用同一 feature ID**。
   - **护栏配置 SSOT（`PhoneEventSettings` 组合入 [config/models/system_settings.py](../../config/models/system_settings.py)）**：
     - `phone_event_reactions_enabled: bool = True`（后台事件响应总开关）
     - `phone_event_max_hops: int = 3`（`1..5`）
     - `phone_event_max_chain_reactions: int = 4`（`1..12`）
     - `phone_event_hourly_budget: int = 30`（`0..500`，`0` 表示禁止后台 LLM 唤醒）
     - `phone_event_cooldown_sec: int = 60`（`0..3600`）
     - 设备级免打扰开关独立存于 `phone_devices.dnd_enabled`。
   - 每次拦截均把结构化原因（`max_hops_reached` / `cooldown` / `budget_exceeded` / `dnd_enabled` / `deduplicated` / `fanout_capped` / `reactions_disabled`）写入审计事件 `suppressed_reason`，供 Event Inspector 直观排查。

---

## 7. 双模式 Intent 路由、Share Sheet 与 `ACTION_PICK` 回调

### 7.1 路由匹配与执行模式（`application/phone/intent_router.py`）

1. **候选过滤**：
   - 若指定 `target_app`（显式 Intent），直接校验该 App 是否启用、存在且具备发送方/目标方所需权限；
   - 否则（隐式 Intent）按 `action` + `mime_type`（支持 `image/*` 等通配）+ `uri` scheme 匹配所有已启用 App 的 `IntentFilter`，按 `priority` 降序排列。
2. **双模式执行**：
   - **`execution_mode = "headless"`**（角色后台行动或插件静默调用）：要求 `target_app` 明确或唯一匹配且声明 `supports_headless = True`；直接调用后端 `IntentHandler` 并返回 `IntentResult`，**不抢占玩家当前前台界面**，仅沉淀通知与事件日志。
   - **`execution_mode = "ui"`**（玩家主动触发或需要展示页面的操作）：
     - `0` 个匹配：抛出结构化 `AppError("phone.intent_no_handler")`；
     - `1` 个匹配（或显式指定 `target_app`）：`<PhoneShell />` 直接切换到目标 App 并注入 `initialIntent`；
     - `>= 2` 个匹配（典型场景：触发 `ACTION_SEND` 分享）：弹出系统 **Share Sheet**，展示所有匹配目标（含 IM 近期会话快捷入口、朋友圈、备忘录与已安装插件 App），由用户点选后带着同一份 `extras` 路由过去。

### 7.2 可恢复、可鉴权且幂等的 `ACTION_PICK` 回调协议

所有带回调的 Intent（`ACTION_PICK` 或显式携带 `request_id` 的请求）以数据库表 `phone_pending_intents` 为唯一权威状态，确保在 `<PhoneShell />` 重载、SSE 断线重连或 Bridge 重启后仍可安全恢复、鉴权并幂等完成：

1. **创建与落库**：
   - 后端校验 `caller_app_id` / `caller_plugin_id` 与目标 App 权限，原子分配 `request_id = f"pir_{uuid4().hex}"`（若调用方自带则按设备唯一性校验防止碰撞），以 `status = "pending"`、`expires_at = now + ttl_sec`（默认 `300s`）写入 `phone_pending_intents`。
   - 同步写入 `phone_events`（`topic = "intent.dispatched"`）并推送 `kind = "intent_sync"` 的流帧。
2. **归属鉴权（完成 / 取消 / 查询）**：
   - 宿主 Master Token 可在用户交互下完成或取消当前设备上的任意 pending picker。
   - 插件作用域令牌（`shp1.`）必须满足严格归属校验：
     - **完成（`status = "ok"` / `"error"`）**：仅当 `token.plugin_id == row.target_plugin_id` 时放行（目标 App 作为选择器返回结果）。
     - **取消（`status = "cancelled"`）与状态查询（`GET`）**：仅当 `token.plugin_id == row.caller_plugin_id`（或 `target_plugin_id` 对自身目标执行取消）时放行。
     - 其余跨插件/伪造 `request_id` 请求统一返回 `403 AppError("phone.intent_forbidden")`。
3. **原子 CAS 完成与幂等重放**：
   - 过期检查：若 `status == "pending"` 且 `now >= expires_at`，原子更新为 `status = "expired"` 并返回 `410 AppError("phone.intent_expired")`。
   - 状态迁移：`UPDATE phone_pending_intents SET status = ?, result_json = ?, completed_at = ? WHERE request_id = ? AND status = 'pending'`；成功后写入 `intent.completed` 事件并推送 `intent_sync` 帧。
   - 幂等重放：若该 `request_id` 已处于终态且请求方为同一合法所有者，重复提交相同结果时直接返回已持久化的 `PhonePendingIntentRecord`（`status` 不变、不重复发事件）；冲突的终态覆盖返回 `409 AppError("phone.intent_already_completed")`。
4. **Hydration 与重连恢复**：
   - `<PhoneShell />` 启动或重连时调用 `GET /api/phone/snapshot?device_id=...` 获取所有未过期 `pendingIntents` 恢复选择模式顶栏；
   - 原调用方（含重启后的插件后端或重载的 iframe）可通过 `GET /api/phone/intents/{request_id}`（或插件受限端点 `GET /api/plugins/{plugin_id}/phone/intents/{request_id}`）查询权威结果，并结合 `intent_sync` 帧的 `cursor` 去重。

---

## 8. 第三方插件双端接入与安全沙箱

安全模型完全沿用 [plugin_auth.py](../../frontend_bridge_core/plugin_auth.py) 的 `shp1.` 域分离 HMAC 令牌与路径隔离 Cookie（`HttpOnly; SameSite=Strict; Path=/api/plugins/{id}/`），杜绝插件越权读写宿主配置或其他插件数据。

### 8.1 分级权限矩阵

| 级别 | 权限标识 | 默认策略 | 适用能力 |
| --- | --- | --- | --- |
| **Tier 1（基础安全）** | `phone.intent.send`、`phone.notify`、`phone.storage.self`、`phone.events.publish.self` | 默认放行 | 拉起 Share Sheet / 分享内容、发送本 App 通知、读写自身 `phone_app_kv`、发布以 `plugin.<id>.` 为前缀的事件 |
| **Tier 2（跨 App / 隐私）** | `phone.events.subscribe.all`、`phone.im.read_summary`、`phone.im.send`、`phone.gallery.read`、`phone.device.peek_character`、`phone.events.wake_character` | 需在 `requested_permissions` 显式声明，并在手机「设置 → 应用权限」中由用户授权开关控制 | 监听跨 App 全量事件、读取 IM/相册摘要、后台向 IM 发消息、触发角色后台 LLM 唤醒、读取角色设备私密数据 |

### 8.2 `plugin_auth.py` 路由白名单扩展

仅向插件作用域令牌开放以下绑定自身 `plugin_id` 的端点，拒绝任何跨插件 `app_id` / `request_id` 或 `/api/config*`、`/api/agent*`、`/api/remote*` 访问：
- `GET / PUT / DELETE /api/plugins/{plugin_id}/phone/kv/{namespace}/{key}`
- `POST /api/plugins/{plugin_id}/phone/intents/dispatch`
- `GET /api/plugins/{plugin_id}/phone/intents/{request_id}`（仅限 `caller_plugin_id` / `target_plugin_id` 查询）
- `POST /api/plugins/{plugin_id}/phone/intents/{request_id}/complete`（严格按 §7.2 校验归属与 CAS）
- `POST /api/plugins/{plugin_id}/phone/events/publish`
- `POST /api/plugins/{plugin_id}/phone/notify`

### 8.3 前端 iframe 通信桥（`window.ShinsekaiPhone`）

在 [plugin_sdk_assets.py](../../frontend_bridge_core/plugin_sdk_assets.py) 注入轻量客户端 JS，并由 [PluginIframeHost.tsx](../../frontend/src/shared/plugin/PluginIframeHost.tsx) 做**严格 `event.origin` + `pluginId` + 请求 Schema 校验**：
- `ShinsekaiPhone.share({ text, title, mediaPath, mimeType, card })` → 封装 `ACTION_SEND`
- `ShinsekaiPhone.dispatchIntent(intent)` / `ShinsekaiPhone.pick(mimeType)` → 创建持久化 `request_id` 并返回 `Promise<IntentResult>`（支持重连后经 `GET /intents/{request_id}` 恢复）
- `ShinsekaiPhone.notify({ title, body, intent })`
- `ShinsekaiPhone.publishEvent(topic, payload)`
- `ShinsekaiPhone.onEvent(cb)` / `ShinsekaiPhone.onIntent(cb)`
- `ShinsekaiPhone.storage.get(key)` / `set(key, value)` → 转发至已鉴权的 `/api/plugins/{plugin_id}/phone/kv/*`

---

## 9. 舞台聊天、IM 与共享记忆双向打通

1. **轻量上下文摘要注入（`[Shinsekai:phone]`）**：
   - `application/phone/stage_bridge.py` 聚合近期未消费的高/低优先级事件（如刚发的朋友圈、刚收到的评论、新增备忘录），经 [context_blocks.py](../../ai/llm/template/session/context_blocks.py) 生成固定 ASCII 哨兵头 `[Shinsekai:phone]` 块注入舞台与 IM 对话上下文。
   - 全部模板文案放在三语 YAML `ai/llm/template/catalog/{zh_CN,en,ja}/session/phone.yaml` 中，遵循 [PROMPT_AND_I18N_ARCHITECTURE_PLAN_zh-CN.md](../architecture/PROMPT_AND_I18N_ARCHITECTURE_PLAN_zh-CN.md) 的 `TextSection` 防格式注入红线。
2. **角色手机行动工具（`ai/tools/phone_tools.py`）**：
   - 通过 `@tool` 自发现暴露受控工具（如 `phone_post_moment`、`phone_comment_moment`、`phone_write_note`、`phone_share_intent`、`phone_read_snapshot`），统一经 `application/phone/` 校验权限与防循环护栏后执行。
3. **共享记忆互通（`MEMORY_MODE_SHARED`）**：
   - 高价值的朋友圈动态、关键互动评论与标记共享的备忘录条目通过 [ai/memory/operations.py](../../ai/memory/operations.py) 的 `memory_remember` 写入共享记忆，使角色在舞台聊天、IM 与手机动态之间维持一致记忆。
4. **舞台感知事件**：
   - 在舞台聊天中展开或收起悬浮手机抽屉时发布 `phone.screen_opened` / `phone.screen_closed`（携带短窗口 `dedup_key` 与低优先级标记），供角色自然察觉玩家正在看手机。

---

## 10. 实时传输、五端边界与前端双形态 UI

### 10.1 统一带游标传输信封（`PhoneStreamFrame`）与 Hydration / 重连语义

SSE 主通道（`GET /api/phone/stream?device_id=player&after_seq=<n>`，同时兼容标准 `Last-Event-ID` 请求头）与轮询降级通道（`GET /api/phone/events?device_id=player&after_seq=<n>&limit=100`）**共享同一套判别联合信封 DTO `PhoneStreamFrame`**（定义于 `sdk/phone/stream.py` 并镜像到前端 `phoneTypes.ts`）：

```ts
export type PhoneStreamKind =
  | "event"
  | "notification_sync"
  | "intent_sync"
  | "resync_required"
  | "heartbeat";

export interface PhoneStreamFrameBase<K extends PhoneStreamKind, P> {
  cursor: number; // 同 device_id 单调递增游标（来自 phone_events.seq；SSE 同步写入 id: <cursor>）
  deviceId: string;
  kind: K;
  timestamp: number;
  payload: P;
}

export type PhoneStreamFrame =
  | PhoneStreamFrameBase<"event", PhoneEventRecord> // 含 seq 与 suppressed_reason 诊断字段
  | PhoneStreamFrameBase<"notification_sync", { notification: PhoneNotification; unreadCounts: Record<string, number> }>
  | PhoneStreamFrameBase<"intent_sync", { pendingIntent: PhonePendingIntentRecord }>
  | PhoneStreamFrameBase<"resync_required", { reason: "cursor_expired" | "device_reset" }>
  | PhoneStreamFrameBase<"heartbeat", Record<string, never>>;

export interface PhoneEventsPollResponse {
  frames: PhoneStreamFrame[];
  nextSeq: number; // 客户端下次轮询使用的 after_seq 游标
  hasMore: boolean;
  resyncRequired: boolean;
}

export interface PhoneSnapshotResponse {
  device: PhoneDevice;
  apps: PhoneAppDescriptor[];
  notifications: PhoneNotification[];
  badgeCounts: Record<string, number>;
  pendingIntents: PhonePendingIntentRecord[];
  recentEvents: PhoneEventRecord[];
  latestSeq: number; // 同一 SQLite 读事务快照水位，作为首次建连的 after_seq
}
```

**游标推进、重连去重与 Hydration 规则**：
1. **首次加载（Hydration）**：客户端先请求 `GET /api/phone/snapshot?device_id=...`（单 SQLite 读事务内一致性读取设备信息、未过期 `pendingIntents`、未读通知角标、近期事件与 `latestSeq`），以 `lastCursor = snapshot.latestSeq` 建立 SSE（或轮询）。
2. **游标推进与去重**：客户端持久化 `lastCursor`，收到帧后按 `(cursor, kind, payload_id)` 幂等去重；仅当 `kind !== "heartbeat"` 且 `frame.cursor > lastCursor` 时推进 `lastCursor = frame.cursor`。SSE 每条非心跳帧同时输出 `id: <cursor>` 供浏览器自动断线重连携带 `Last-Event-ID`。
3. **过期游标恢复**：当服务端检测到请求 `after_seq` 已被事件保留策略裁剪或早于当前设备起点时，SSE 发送 `kind = "resync_required"` 帧（轮询返回 `resyncRequired: true`）；客户端立即重新调用 `GET /api/phone/snapshot` 全量校准并重置 `lastCursor = snapshot.latestSeq`。
4. **跨端穿透**：相比新增 WebSocket 端口，标准 SSE + 游标轮询可无缝穿透 Desktop Tauri、Web Bridge、Android Chaquopy 本地桥、LAN 及 Rust Iroh P2P `LocalProxy`。

### 10.2 五端与预览兼容性矩阵

| 运行形态 | 支持范围 | 实现策略 |
| --- | --- | --- |
| **Desktop Tauri / Web Bridge** | 完整支持 | 完整 `SqlitePhoneStore`、Event Bus、Intent Router、角色异步响应、4 个内置 App 与第三方插件 App |
| **LAN / Iroh P2P 远程伴聊** | 完整支持 | 复用 PC 端 Python HTTP + SSE 流，远程前端走同一套 `phoneHttpPlatform.ts` |
| **Browser Preview** | 完整可交互 | `phonePreviewPlatform.ts` 内置内存版 Event Bus、Intent Router、Share Sheet、模拟角色互动与 4 个内置 App，便于零后端 UI 验证 |
| **Android 内嵌 Python** | 内置 App 完整支持 | 按 [ANDROID_EMBEDDED_CHAT_RUNTIME_PLAN_zh-CN.md](../android/ANDROID_EMBEDDED_CHAT_RUNTIME_PLAN_zh-CN.md) 与 `is_mobile()` 运行 `SqlitePhoneStore` 与 4 个内置 App，自动跳过第三方桌面插件 |
| **Standalone / Toy（纯前端离线）** | 仅预留接口 | `phoneStandaloneStub.ts` 保留类型一致的 stub 端口，按 `isStandaloneRuntimeActive()` 优雅提示需连接本地运行时 |

### 10.3 前端双形态 UI 与首批 4 个内置 App

- **共享壳 `<PhoneShell mode="workspace" | "drawer" />`**（`frontend/src/features/virtual-phone/`）：
  - 复用 Shinsekai 主题变量（`--theme-accent`、明暗模式、圆角与密度）和三语 i18n 字典（新增 `virtualPhone.ts` 切片，零硬编码 CJK）。
  - 包含状态栏（时间/信号/免打扰/未读指示）、下拉通知中心、桌面 App 网格、统一顶栏与返回手势条、全局 **Share Sheet** 与 `ACTION_PICK` 选择栏。
  - **独立工作台页（`/phone`）**：侧边栏新增「虚拟手机」入口；宽屏下左侧/居中展示手机壳，右侧可展开 **Event Bus & Intent Inspector**（实时事件流、按 `correlation_id` 渲染因果传播树、一键注入测试事件/Intent、显示 `suppressed_reason`）。
  - **舞台悬浮手机抽屉**：在聊天舞台顶栏/工具栏提供带未读角标的手机图标按钮，点开滑出紧凑版 `<PhoneShell mode="drawer" />`。
- **首批 4 个内置 App（全部遵循 `PhoneAppContribution`）**：
  1. **`shinsekai.im`（即时通信）**：复用 PR `#661` 的 `InstantMessageView`（新增紧凑手机壳模式），保留原聊天管理入口；注册 `ACTION_SEND`（转发到指定会话）、`ACTION_CALL`、`ACTION_COMPOSE`、`ACTION_VIEW`，并同步消息/通话事件至总线。
  2. **`shinsekai.moments`（朋友圈动态）**：支持图文与跨 App 分享卡片发帖、点赞与角色异步评论、接收 `ACTION_SEND` 预填草稿；发帖触发 `social.post_created`。
  3. **`shinsekai.gallery`（虚拟相册）**：订阅 `photo.captured` 自动归档 T2I、截屏、IM 收图与插件生图，提供 `ACTION_PICK`（`image/*`）与一键 `ACTION_SEND`。
  4. **`shinsekai.notes`（备忘录）**：按 `device_id` 隔离玩家笔记与角色私密/共享笔记，接收 `ACTION_SEND`（`text/plain`）收藏片段，支持角色自动记录并写入共享记忆。

---

## 11. 分阶段实施路线、验证门禁与风险清单

### 11.1 分阶段交付路线

| 阶段 | 核心交付 | 验收标准 |
| --- | --- | --- |
| **Phase 1：OS 内核 + IM 接入 + 双形态壳 + Inspector** | `sdk/phone/`（含 `PhoneEventInput` / `PhoneEventRecord` / `PhoneStreamFrame` / `PhonePendingIntentRecord`）、`MAIN_DB_MIGRATIONS` 追加 11 张表、`SqlitePhoneStore`、`EventBus` + `PropagationGuard` + `IntentRouter` + `Permissions`、`phone_routes.py`（snapshot / REST / SSE）、`PhoneShell`（独立页 + 舞台悬浮抽屉 + 通知中心 + Share Sheet + Event Inspector）、`shinsekai.im` 接入与 Browser Preview | 根事件自动分配非空 `correlation_id`；`phone_event_dedup` 窗口去重与审计可见；SSE/轮询共享 `PhoneStreamFrame` 并支持 `resync_required`；Share Sheet 可经 `ACTION_SEND` 发送至 IM 会话；前后端架构守卫与单测全绿 |
| **Phase 2：三大联动内置 App（相册 / 朋友圈 / 备忘录）** | `gallery_app.py`、`moments_app.py`、`notes_app.py` 及手机端视图；打通 T2I / 截屏 → `photo.captured` → 相册 → 持久化 `ACTION_PICK` / `ACTION_SEND` → 朋友圈 / IM / 备忘录闭环 | 相册选图分享、朋友圈调用 `ACTION_PICK` 挑图（刷新页面后仍可恢复并幂等完成）、跨 App 分享卡片与通知深链全部跑通并通过浏览器预览实测 |
| **Phase 3：角色自主事件传播 + 路由 SSOT + 舞台 / IM 双向打通** | `LLM_FEATURES` 注册 `phone_event`（归入 `tier_save` + 前端 `llmRoutingSchema.ts` 三语标签 + `config.models.sync`）、`SystemConfig` 组合 `PhoneEventSettings`、`character_reactor.py`（按 `llm_features` 选模 + `usage_feature("phone_event")` + 4 道护栏）、`stage_bridge.py`（`[Shinsekai:phone]` 摘要 + `@tool` 手机工具 + 三语 YAML）、`MEMORY_MODE_SHARED` 写入 | 发朋友圈或状态变更可受控唤醒 1~2 位角色互动且确实命中 `phone_event` 配置的副模型，触发链在 `max_hops` 处安全收敛不死循环，舞台对话可自然引用近期手机动态 |
| **Phase 4：第三方插件 Phone SDK + 权限 UI + 示例插件** | `sdk/register/phone.py` + `plugin_system` 收集绑定 + `plugin_auth.py` 扩展（含 `request_id` 归属鉴权）+ `window.ShinsekaiPhone` iframe Bridge + 手机「设置 → 应用权限」页 + 1 个官方示例插件 App（如迷你音乐/天气卡片） | 第三方插件零改宿主代码即可注册手机 App、监听事件、读写隔离 KV、拉起 Share Sheet / `ACTION_PICK` 并受 Tier 2 权限开关约束 |

### 11.2 自动化验证门禁

- **Python**：`test/unit/architecture/`（含 `test_import_boundaries.py`、`test_mobile_boundary.py`、`test_i18n_boundaries.py`）、`test/unit/ai/llm/template/test_catalog_integrity.py`、`test/unit/sdk/test_phone_contracts.py`、`test/unit/core/storage/test_phone_store.py`（含 `MAIN_DB_MIGRATIONS` 升降级、去重窗口过期与 pending intent CAS）、`test/unit/application/phone/`，以及 `python -m config.models.sync --check` 和 `python -m ai.llm.template.sync_standalone --check`。
- **Frontend**：`pnpm format:check`、`pnpm lint:types`、`pnpm build`、`pnpm test`（含 `llmRoutingSchema.test.ts`、`i18nHardcodeBoundary.test.ts` 与 `src/test/features/virtual-phone/`）、三语字典一致性校验。
- **体积约束**：全部新增/实质修改源码文件严格保持 `<= 500` 行。

### 11.3 主要风险与缓解措施

| 风险 | 缓解措施 |
| --- | --- |
| **多角色事件互相唤醒导致死循环与高额 Token** | 强制实施非空 `correlation_id`、`phone_event_max_hops`（默认 3）、设备+窗口隔离的 `phone_event_dedup`、角色冷却、`correlation_id` 扇出上限（<= 4）与每小时预算闸门；`phone_event` 正式接入 `LLM_FEATURES` 默认路由 `tier_save` |
| **插件 iframe 伪造 `postMessage` 或跨插件越权完成 `ACTION_PICK`** | `PluginIframeHost` 严格校验 `event.origin` 与 `pluginId`；后端路由仅信任 `shp1.` HMAC 令牌内的 `plugin_id`，强校验 `target_plugin_id` / `caller_plugin_id` 与 Tier 2 权限表，并以 CAS 保证单次完成 |
| **IM 与事件总线双重触发回复** | 默认对 `im.*` 事件禁用 `CharacterReactor` 的二次后台 LLM 唤醒，仅作为确定性同步与低优先级上下文摘要来源 |
| **主库 schema 漂移或双套迁移路径** | 所有 11 张 Phone 表统一纳入 `MAIN_DB_MIGRATIONS` 由 `PRAGMA user_version` 管理，`SqlitePhoneStore` 禁止自建表 |
| **Android 端误引入桌面插件依赖** | `phone_app_registry` 在 `sdk.desktop_only.is_mobile()` 为真时仅注册内置 App 并跳过 `plugin_system` 加载，由 `test_mobile_boundary.py` 守卫 |
| **与 PR `#661`（IM）并行演进产生冲突** | 本阶段仅提交独立设计文档；待实施 Phase 1 时基于最新 `main`（或已合入的 `feat/instant-message`）开独立 worktree 开发 |
