# Shinsekai AI 虚拟手机（Virtual Phone OS）架构设计

> **状态**：设计评审中（RFC / 待分期实施）
> **拟定源码目录**：`sdk/phone/`、`sdk/register/phone.py`、`core/storage/stores/phone_{models,store}.py`、`application/phone/`、`ai/tools/phone_tools.py`、`ai/llm/template/catalog/{zh_CN,en,ja}/session/phone.yaml`、`plugin_system/host/service.py`、`frontend_bridge_core/{routes/phone_routes.py,plugin_auth.py,plugin_sdk_assets.py}`、`frontend/src/{entities/phone/,features/virtual-phone/,shared/platform/slices/phone*}`
> **单一事实源（SSOT）**：
> - 事件 / Intent / App / 权限契约：`sdk/phone/`（拟定）
> - SQLite 表模型与迁移：`core/storage/stores/phone_models.py`（拟定）
> - 三语提示词：`ai/llm/template/catalog/{zh_CN,en,ja}/session/phone.yaml`（拟定，改动后执行 `ai.llm.template.sync_standalone`）
> **拟定守卫测试**：`test/unit/architecture/test_import_boundaries.py`、`test/unit/architecture/test_mobile_boundary.py`、`test/unit/architecture/test_i18n_boundaries.py`、`test/unit/ai/llm/template/test_catalog_integrity.py`、`test/unit/sdk/test_phone_contracts.py`、`test/unit/application/phone/`、`frontend/src/test/features/virtual-phone/`、`frontend/src/test/architecture/i18nHardcodeBoundary.test.ts`
> **关联模块**：即时通信（PR `#661`，独立 `im_threads` / `im_messages`）作为首个原生手机 App `shinsekai.im` 接入。

---

## 1. 目标、核心设计决策与非目标（Non-goals）

Shinsekai 希望提供一个面向角色扮演与第三方插件扩展的轻量 **AI 虚拟手机操作系统（Virtual Phone OS）**：玩家可以在与新世界主题一致的手机壳中收发消息、刷动态、管理相册与备忘录、分享卡片并查看通知；角色和第三方插件则通过统一的 **Event Bus（因果事件总线）** 与 **双模式 Intent 路由器** 形成可控的涌现互动。

### 1.1 已锁定的核心设计决策

| 维度 | 最终决策 |
| --- | --- |
| **系统落位** | Shinsekai 内置一等子系统（`sdk/phone/`、`core/storage/stores/phone_*`、`application/phone/`、`frontend/src/features/virtual-phone/`），不作为外部仓库或纯插件拼接 |
| **设备归属模型** | **多设备模型（按 `device_id` 隔离）**：MVP 默认展示玩家主手机（`device_id = "player"`），角色通过虚拟云端/网络互动，底层保留每角色独立虚拟设备与私密内容查看扩展能力 |
| **事件传播机制** | **分层双通道总线**：App / 插件实时确定性响应 + 角色 LLM 受规则 / 冷却 / `max_hops` / 预算门控异步唤醒 + 低优先级事件汇总为 `[Shinsekai:phone]` 上下文摘要 |
| **Intent & Share** | **双模式 Intent（UI 路由 + `headless` 后台静默执行）+ `request_id` 结果回调**；支持 `ACTION_SEND` / `VIEW` / `PICK` / `CALL` / `COMPOSE` / `NOTIFY` 与统一 Share Sheet |
| **插件接入与安全** | **Python SDK（`sdk/register/phone.py`）+ iframe `postMessage` Bridge（`window.ShinsekaiPhone`）双端接入**；沿用 `shp1.` HMAC 作用域令牌与 Tier 1 / Tier 2 分级权限开关 |
| **前端 UI 形态** | **双形态共享 `<PhoneShell />`**：主导航独立「虚拟手机」页（宽屏可旁挂实时 Event / Intent 监视器）+ 舞台聊天页随时可呼出的悬浮手机抽屉 |
| **MVP 首批内置 App** | **复用现有 IM**（保留原聊天管理入口，同时作为原生 App `shinsekai.im`）+ **朋友圈动态（`shinsekai.moments`）** + **相册（`shinsekai.gallery`）** + **备忘录（`shinsekai.notes`）**，全部走同一套 `PhoneAppContribution` 契约 |
| **与舞台 / IM / 记忆打通** | **双向打通**：独立手机事件调度器（`usage_feature("phone_event")` + 可配轻量辅助模型）+ 舞台/IM 注入 `[Shinsekai:phone]` 摘要与手机行动工具 + 高价值动态/备忘写入 `MEMORY_MODE_SHARED` |
| **多端边界** | Desktop / Web Bridge / LAN & P2P 完整运行 + Browser Preview 完整可交互；Android 内嵌 Python 仅跑内置 App（遵守 `is_mobile()` 跳过桌面插件）；Standalone / Toy 仅预留平台接口 stub |

### 1.2 非目标（Non-goals）

- **不模拟真实 Android OS / APK 运行时**：不引入 QEMU、容器化安卓系统或原生 APK 加载器，所有虚拟 App 均为 React 组件或受沙箱隔离的插件 iframe。
- **不做像素级 GUI 点击 Agent**：角色不通过截屏识别坐标操作手机；每个 App 向 AI 暴露极简语义摘要（State Snapshot）与声明式结构化动作（`PhoneActionSpec`）。
- **不允许无边界的 LLM 连锁循环**：事件传播严格受跳数上限、去重、冷却、单链扇出与每小时预算保护，不允许两个角色无限互赞/互发消息消耗 Token。
- **不直接读写 `data/` 散落文件**：全部手机状态、事件日志、通知、权限与插件 App KV 均通过 `SqlitePhoneStore` 写入 `data/shinsekai.db`；图片等媒体资产复用既有 `StorageLayout` 与 `BridgeResourceUrls.media_url()`。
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
| [core/storage/sqlite_engine.py](../../core/storage/sqlite_engine.py) | 统一 SQLite 引擎（WAL、嵌套事务、超时控制） | 承载 `SqlitePhoneStore` 的 9 张独立表，保证事件追加与去重事务原子性 |
| [application/runtime/stores.py](../../application/runtime/stores.py) | `AppStores` 统一装配根与生命周期管理 | 注册 `phones: SqlitePhoneStore`，启动期幂等调用 `migrate()` 建表，保持 `MAIN_DB_MIGRATIONS` 版本不变 |
| [frontend_bridge_core/routes/discovery.py](../../frontend_bridge_core/routes/discovery.py) | Bridge 路由自动发现机制 | 新增自发现模块 `frontend_bridge_core/routes/phone_routes.py` 导出 `ROUTES` / `PHONE_ROUTES`，免改集中路由表 |
| [ai/llm/template/session/context_blocks.py](../../ai/llm/template/session/context_blocks.py) | ASCII 哨兵头上下文注入块 | 新增 `[Shinsekai:phone]` 上下文摘要块；全部提示词正文放入 `ai/llm/template/catalog/{zh_CN,en,ja}/session/phone.yaml` |
| [ai/memory/operations.py](../../ai/memory/operations.py) | 共享记忆（`MEMORY_MODE_SHARED`）写入与召回 | 将高价值动态/备忘录通过既有 `memory_remember` 写入跨存档共享记忆 |
| [sdk/adapters/usage.py](../../sdk/adapters/usage.py) | `usage_feature(...)` 计费与用量归因上下文 | 所有后台角色事件响应包裹 `with usage_feature("phone_event"):`，计入全局用量统计 |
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
    ST["core/storage/stores/\nphone_models.py + phone_store.py\n(data/shinsekai.db 幂等建表)"]
    SDK["sdk/phone/ + sdk/register/phone.py\nPhoneEvent / PhoneIntent / IntentFilter / PhoneAppContribution"]

    FE --> BR
    BR --> APP
    APP --> PS
    APP --> ST
    APP --> SDK
    PS --> SDK
    ST --> SDK
```

### 拟定模块清单

| 层级 | 拟定路径 | 单一职责 |
| --- | --- | --- |
| `sdk/` | `sdk/phone/{events,intents,apps,permissions}.py` | 纯契约 dataclass、常量、URI 解析与权限标识定义（零宿主实现依赖） |
| `sdk/` | `sdk/register/phone.py` | `_PhoneRegistrationMixin`，暴露 `register_phone_app` / `event_listener` / `intent_handler` |
| `core/` | `core/storage/stores/phone_models.py`、`phone_store.py` | 9 张表 Pydantic/DDL 映射、幂等 `ensure_phone_tables()` 与 `SqlitePhoneStore` 仓储 |
| `ai/` | `ai/tools/phone_tools.py`、`ai/llm/template/catalog/{zh_CN,en,ja}/session/phone.yaml` | 角色侧自发现 `@tool` 手机行动工具与三语事件/摘要提示词 |
| `plugin_system/` | `plugin_system/host/service.py`（最小增量） | 收集并暴露插件注册的 Phone 贡献，通过 `PluginRuntimeBindings` 注入宿主 |
| `application/` | `application/phone/{event_bus,propagation_guard,intent_router,permissions,character_reactor,stage_bridge,app_registry}.py` | 事件总线、四道防循环护栏、双模式 Intent 分发、分级权限检查、异步角色响应编排、舞台/记忆双向桥接 |
| `application/` | `application/phone/builtin_apps/{im_app,moments_app,gallery_app,notes_app}.py` | 4 个首批内置 App 的 `PhoneAppContribution` 注册、摘要生成与 Handler |
| `frontend_bridge_core/` | `routes/phone_routes.py`（增量扩展 `plugin_auth.py`、`plugin_sdk_assets.py`） | HTTP REST + SSE `/api/phone/stream`、插件 scoped KV/Intent/Event 路由、iframe Bridge JS 注入 |
| `frontend/` | `src/shared/platform/slices/phone{Types,HttpPlatform,PreviewPlatform,StandaloneStub}.ts`、`src/entities/phone/` | 跨端平台端口、Browser Preview 内存版内核、React Query 仓储封装 |
| `frontend/` | `src/features/virtual-phone/`（含 `components/`、`apps/`、`inspector/`） | 共享 `<PhoneShell />`、桌面网格、通知中心、Share Sheet、`ACTION_PICK` 顶栏、Event/Intent Inspector 与 4 个内置 App 视图 |

---

## 4. 多设备数据模型与持久化表结构（`data/shinsekai.db`）

沿用 [STORAGE_ARCHITECTURE_PLAN_zh-CN.md](../architecture/STORAGE_ARCHITECTURE_PLAN_zh-CN.md) 与 PR `#661` `SqliteImStore` 的约定：由 `SqlitePhoneStore.migrate()` 幂等调用 `ensure_phone_tables(connection)` 创建独立表，**不强行提升 `MAIN_DB_MIGRATIONS` 主版本号**，所有设备相关表均包含 `device_id` 实现天然隔离。

| 表名 | 核心字段 | 索引与约束 | 用途 |
| --- | --- | --- | --- |
| `phone_devices` | `device_id` (PK), `owner_type` (`player` / `character`), `owner_id`, `display_name`, `wallpaper`, `dnd_enabled`, `settings_json`, `updated_at` | `UNIQUE(owner_type, owner_id)` | 多设备元数据（默认初始化 `device_id = "player"`） |
| `phone_events` | `seq` (PK AUTOINCREMENT), `event_id` (UNIQUE), `device_id`, `topic`, `actor_type`, `actor_id`, `source_app`, `payload_json`, `causation_id`, `correlation_id`, `hop_count`, `dedup_key`, `suppressed_reason`, `created_at` | `(device_id, seq)`, `(topic, created_at)`, `(correlation_id)`, `UNIQUE(dedup_key) WHERE dedup_key IS NOT NULL` | 持久化有序事件总线日志、SSE 游标回放、Inspector 因果传播树与拦截诊断 |
| `phone_notifications` | `notification_id` (PK), `device_id`, `app_id`, `title`, `body`, `icon`, `intent_json`, `event_id`, `is_read`, `is_dismissed`, `created_at` | `(device_id, is_dismissed, created_at DESC)` | 通知中心、未读角标计数、点击跳转 Deep Link Intent |
| `phone_app_permissions` | `device_id`, `app_id`, `permission`, `granted`, `updated_at` | `PRIMARY KEY (device_id, app_id, permission)` | 插件与内置 App 的 Tier 2 敏感权限授权状态 |
| `phone_app_kv` | `device_id`, `app_id`, `namespace`, `key`, `value_json`, `updated_at` | `PRIMARY KEY (device_id, app_id, namespace, key)` | 为第三方插件 App 提供沙箱隔离的 KV 持久化（替代散落文件 I/O） |
| `phone_moments` | `post_id` (PK), `author_type`, `author_id`, `text`, `media_json`, `shared_card_json`, `visibility`, `created_at` | `(created_at DESC)` | 朋友圈/动态（全局虚拟云端动态流，支持图文与跨 App 分享卡片） |
| `phone_moment_reactions` | `reaction_id` (PK), `post_id` (FK ON DELETE CASCADE), `actor_type`, `actor_id`, `kind` (`like` / `comment`), `content`, `reply_to_id`, `created_at` | `(post_id, created_at)` | 动态点赞与角色/玩家评论 |
| `phone_gallery_items` | `item_id` (PK), `device_id`, `media_path`, `mime_type`, `source_app`, `caption`, `tags_json`, `created_at` | `(device_id, created_at DESC)` | 虚拟相册（归档 T2I、截屏、IM 图片、插件生图） |
| `phone_notes` | `note_id` (PK), `device_id`, `owner_id`, `title`, `body`, `tags_json`, `visibility` (`shared` / `private`), `updated_at` | `(device_id, updated_at DESC)` | 备忘录/日记（支持后续按关系好感度解锁查看角色私密笔记） |

### 多设备扩展预留
- 后续若开放「查看角色手机」，只需按 `owner_type = "character"`、`owner_id = <character_id>` 创建对应 `device_id`（例如 `char:<id>`），并结合 `phone.device.peek_character` 权限与关系/好感度门控切换 `<PhoneShell deviceId={...} />`，无需重构表结构或 Event Bus。

---

## 5. SDK 公共契约与注册体系（`sdk/phone/` + `sdk/register/phone.py`）

### 5.1 核心数据契约

```python
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any, Literal

ActorType = Literal["player", "character", "app", "system"]
ExecutionMode = Literal["ui", "headless"]

ACTION_SEND = "shinsekai.intent.action.SEND"
ACTION_VIEW = "shinsekai.intent.action.VIEW"
ACTION_PICK = "shinsekai.intent.action.PICK"
ACTION_CALL = "shinsekai.intent.action.CALL"
ACTION_COMPOSE = "shinsekai.intent.action.COMPOSE"
ACTION_NOTIFY = "shinsekai.intent.action.NOTIFY"

@dataclass(frozen=True)
class PhoneEvent:
    event_id: str
    device_id: str
    topic: str  # 规范: <domain>.<verb>，例如 social.post_created
    actor_type: ActorType
    actor_id: str
    source_app: str
    payload: Mapping[str, Any] = field(default_factory=dict)
    causation_id: str | None = None
    correlation_id: str = ""
    hop_count: int = 0
    dedup_key: str | None = None
    created_at: float = 0.0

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
    request_id: str | None = None  # 非空表示等待 IntentResult 回调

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
    handler: Callable[[PhoneEvent], None],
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
    participant Guard as "PropagationGuard"
    participant Det as "确定性监听器 (App / 插件 / 通知 / SSE)"
    participant AI as "CharacterReactor (异步 LLM)"

    Src->>Bus: publish(PhoneEvent, causation_id, hop_count)
    Bus->>Bus: "1. dedup_key 去重并写入 phone_events (生成 seq)"
    Bus-->>Det: "2. 立即投递至订阅 App、通知生成与 SSE 推送"
    Bus->>Guard: "3. 评估是否触发角色 LLM 响应"
    alt "放行 (未超 max_hops / 未冷却 / 未超预算 / 非免打扰)"
        Guard-->>AI: "异步调度目标角色 (usage_feature=phone_event)"
        AI->>AI: "读取受影响 App 摘要 + 共享记忆 -> 产出结构化行动"
        AI->>Bus: "执行行动并发布新事件 (causation_id=原ID, hop_count+1)"
    else "拦截或降级"
        Guard->>Bus: "记录 suppressed_reason 供 Inspector 可视化与摘要折叠"
    end
```

### 四道硬护栏（`application/phone/propagation_guard.py`）

1. **因果跳数上限（`max_hops`，默认 `3`，可配置范围 `1..5`）**：用户/系统初始事件 `hop_count = 0`；由角色事件响应产生的新事件自动继承原 `correlation_id` 且 `hop_count = parent.hop_count + 1`；达到 `max_hops` 后仅执行确定性监听器（更新 UI/通知/相册等），**严禁继续唤醒 LLM**。
2. **去重窗口（`dedup_key`）**：数据库层通过部分唯一索引对同一主体短时间内的重复操作（如连续点赞、同一媒体路径重复入库）执行幂等去重，不重复触发下游。
3. **冷却与单链扇出闸门**：
   - 每位角色对同一 `topic` 维护独立冷却窗口（如 `social.post_created` 60s；`im.*` 默认跳过后台二次唤醒，避免与 IM 自有回复逻辑冲突）；
   - 单条 `correlation_id` 限制最多触发的 LLM 角色响应总数（默认 `<= 4` 次）；多角色场景按关系亲密度/提及关系挑选 `1..2` 位最相关角色响应，避免全员刷屏。
4. **费用计量、轻量模型与免打扰开关**：
   - 全部后台角色事件响应统一包裹 `with usage_feature("phone_event"):`，优先走用户配置的轻量辅助模型（未配置则回退主 LLM），真实计入用量与成本面板；
   - 提供「后台事件响应总开关」「每小时最大事件响应次数」与「手机免打扰模式」；每次拦截都会把结构化原因（`max_hops_reached` / `cooldown` / `budget_exceeded` / `dnd_enabled` / `deduplicated` / `fanout_capped`）写入 `suppressed_reason`，供 Event Inspector 直观排查。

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

### 7.2 `ACTION_PICK` 异步结果回调

1. 调用方（如朋友圈发帖页或插件 iframe）派发 `PhoneIntent(action=ACTION_PICK, mime_type="image/*", request_id="req_xxx")`。
2. `<PhoneShell />` 以「选择模式」打开匹配目标（默认 `shinsekai.gallery`），顶部显示取消与确认条。
3. 用户选中素材后调用 `POST /api/phone/intents/{request_id}/complete`，携带 `{ status: "ok", data: { mediaPath, mimeType, caption } }`；取消则返回 `status: "cancelled"`。
4. 后端发布 `intent.completed` 事件，并通过 SSE / React 回调 / iframe `postMessage` 把 `IntentResult` 回传给原调用方。

---

## 8. 第三方插件双端接入与安全沙箱

安全模型完全沿用 [plugin_auth.py](../../frontend_bridge_core/plugin_auth.py) 的 `shp1.` 域分离 HMAC 令牌与路径隔离 Cookie（`HttpOnly; SameSite=Strict; Path=/api/plugins/{id}/`），杜绝插件越权读写宿主配置或其他插件数据。

### 8.1 分级权限矩阵

| 级别 | 权限标识 | 默认策略 | 适用能力 |
| --- | --- | --- | --- |
| **Tier 1（基础安全）** | `phone.intent.send`、`phone.notify`、`phone.storage.self`、`phone.events.publish.self` | 默认放行 | 拉起 Share Sheet / 分享内容、发送本 App 通知、读写自身 `phone_app_kv`、发布以 `plugin.<id>.` 为前缀的事件 |
| **Tier 2（跨 App / 隐私）** | `phone.events.subscribe.all`、`phone.im.read_summary`、`phone.im.send`、`phone.gallery.read`、`phone.device.peek_character`、`phone.events.wake_character` | 需在 `requested_permissions` 显式声明，并在手机「设置 → 应用权限」中由用户授权开关控制 | 监听跨 App 全量事件、读取 IM/相册摘要、后台向 IM 发消息、触发角色后台 LLM 唤醒、读取角色设备私密数据 |

### 8.2 `plugin_auth.py` 路由白名单扩展

仅向插件作用域令牌开放以下绑定自身 `plugin_id` 的端点，拒绝任何跨插件 `app_id` 或 `/api/config*`、`/api/agent*`、`/api/remote*` 访问：
- `GET / PUT / DELETE /api/plugins/{plugin_id}/phone/kv/{namespace}/{key}`
- `POST /api/plugins/{plugin_id}/phone/intents/dispatch`
- `POST /api/plugins/{plugin_id}/phone/events/publish`
- `POST /api/plugins/{plugin_id}/phone/notify`

### 8.3 前端 iframe 通信桥（`window.ShinsekaiPhone`）

在 [plugin_sdk_assets.py](../../frontend_bridge_core/plugin_sdk_assets.py) 注入轻量客户端 JS，并由 [PluginIframeHost.tsx](../../frontend/src/shared/plugin/PluginIframeHost.tsx) 做**严格 `event.origin` + `pluginId` + 请求 Schema 校验**：
- `ShinsekaiPhone.share({ text, title, mediaPath, mimeType, card })` → 封装 `ACTION_SEND`
- `ShinsekaiPhone.dispatchIntent(intent)` / `ShinsekaiPhone.pick(mimeType)` → 返回 `Promise<IntentResult>`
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
   - 在舞台聊天中展开或收起悬浮手机抽屉时发布 `phone.screen_opened` / `phone.screen_closed`（携带低优先级与去重），供角色自然察觉玩家正在看手机。

---

## 10. 实时传输、五端边界与前端双形态 UI

### 10.1 实时推送协议（兼容全链路代理）

- **主通道**：`GET /api/phone/stream?device_id=player&after_seq=<n>` 使用标准 HTTP **SSE（`text/event-stream`）**，按 `seq` 增量推送 `PhoneEvent`、通知更新与未读角标。
- **降级通道**：`GET /api/phone/events?device_id=player&after_seq=<n>` 游标轮询回退。
- 相比新增 WebSocket 端口，标准 SSE 可无缝穿透 Desktop Tauri、Web Bridge、Android Chaquopy 本地桥、LAN 及 Rust Iroh P2P `LocalProxy`。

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
| **Phase 1：OS 内核 + IM 接入 + 双形态壳 + Inspector** | `sdk/phone/`、`SqlitePhoneStore`、`EventBus` + `PropagationGuard` + `IntentRouter` + `Permissions`、`phone_routes.py`（REST + SSE）、`PhoneShell`（独立页 + 舞台悬浮抽屉 + 通知中心 + Share Sheet + Event Inspector）、`shinsekai.im` 接入与 Browser Preview | 任意测试/IM 动作触发事件并在 Inspector 实时显示因果链；Share Sheet 可将文本/卡片经 `ACTION_SEND` 发送至指定 IM 会话；前后端架构守卫与单测全绿 |
| **Phase 2：三大联动内置 App（相册 / 朋友圈 / 备忘录）** | `gallery_app.py`、`moments_app.py`、`notes_app.py` 及手机端视图；打通 T2I / 截屏 → `photo.captured` → 相册 → `ACTION_PICK` / `ACTION_SEND` → 朋友圈 / IM / 备忘录闭环 | 相册选图分享、朋友圈调用 `ACTION_PICK` 挑图、跨 App 分享卡片与通知深链全部跑通并通过浏览器预览实测 |
| **Phase 3：角色自主事件传播 + 舞台 / IM 双向打通** | `character_reactor.py`（`usage_feature("phone_event")` + 辅助模型路由 + 4 道护栏）、`stage_bridge.py`（`[Shinsekai:phone]` 摘要 + `@tool` 手机工具 + 三语 YAML）、`MEMORY_MODE_SHARED` 写入 | 发朋友圈或状态变更可受控唤醒 1~2 位角色互动，触发链在 `max_hops` 处安全收敛不死循环，舞台对话可自然引用近期手机动态 |
| **Phase 4：第三方插件 Phone SDK + 权限 UI + 示例插件** | `sdk/register/phone.py` + `plugin_system` 收集绑定 + `plugin_auth.py` 扩展 + `window.ShinsekaiPhone` iframe Bridge + 手机「设置 → 应用权限」页 + 1 个官方示例插件 App（如迷你音乐/天气卡片） | 第三方插件零改宿主代码即可注册手机 App、监听事件、读写隔离 KV、拉起 Share Sheet 并受 Tier 2 权限开关约束 |

### 11.2 自动化验证门禁

- **Python**：`test/unit/architecture/`（含 `test_import_boundaries.py`、`test_mobile_boundary.py`、`test_i18n_boundaries.py`）、`test/unit/ai/llm/template/test_catalog_integrity.py`、`test/unit/sdk/test_phone_contracts.py`、`test/unit/core/storage/test_phone_store.py`、`test/unit/application/phone/` 及 `ai.llm.template.sync_standalone --check`。
- **Frontend**：`pnpm format:check`、`pnpm lint:types`、`pnpm build`、`pnpm test`（含 `i18nHardcodeBoundary.test.ts` 与 `src/test/features/virtual-phone/`）、三语字典一致性校验。
- **体积约束**：全部新增/实质修改源码文件严格保持 `<= 500` 行。

### 11.3 主要风险与缓解措施

| 风险 | 缓解措施 |
| --- | --- |
| **多角色事件互相唤醒导致死循环与高额 Token** | 强制实施 `max_hops`（默认 3）、`dedup_key`、角色冷却、`correlation_id` 扇出上限（<= 4）与每小时预算闸门，并默认走轻量辅助模型 |
| **插件 iframe 伪造 `postMessage` 或跨插件越权** | `PluginIframeHost` 严格校验 `event.origin` 与 `pluginId`；后端路由仅信任 `shp1.` HMAC 令牌内的 `plugin_id` 并强校验 Tier 2 权限表 |
| **IM 与事件总线双重触发回复** | 默认对 `im.*` 事件禁用 `CharacterReactor` 的二次后台 LLM 唤醒，仅作为确定性同步与低优先级上下文摘要来源 |
| **Android 端误引入桌面插件依赖** | `phone_app_registry` 在 `sdk.desktop_only.is_mobile()` 为真时仅注册内置 App 并跳过 `plugin_system` 加载，由 `test_mobile_boundary.py` 守卫 |
| **与 PR `#661`（IM）并行演进产生冲突** | 本阶段仅提交独立设计文档；待实施 Phase 1 时基于最新 `main`（或已合入的 `feat/instant-message`）开独立 worktree 开发 |
