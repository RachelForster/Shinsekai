# 前端与跨端 Platform Adapter 架构

> **状态**：生效（现行设计基准）
> **对应源码目录**：`frontend/src/{app,features,entities,modules,shared}/`、`sdk/chat_ui_theme/`、`assets/chat_ui_themes/`
> **单一事实源（SSOT）**：
> - 跨端平台接口契约：`frontend/src/shared/platform/types.ts`（`ShinsekaiPlatform`，24 个领域端口）
> - 运行时目标与连接模式解析：`frontend/src/shared/platform/runtimeTarget.ts` 与 `platform.ts`
> - Provider 规格与配置默认值镜像：`frontend/src/shared/config/{providerSpecs.ts,configDefaults.ts,perceptionDefaults.ts}`（分别源自 `config/specs/` 与 `config/models/`）
> - 三语 UI 字典：`frontend/src/shared/i18n/messages/{zh_CN,en,ja}/*.ts`（18 个顶层域切片）
> - 聊天舞台皮肤 Schema 与校验器：`sdk/chat_ui_theme/schema.py` 与 `frontend/src/shared/theme/chatTheme.ts`
> **关联架构守卫测试**：
> - `frontend/src/test/architecture/characterVisualBoundaries.test.ts`
> - `frontend/src/test/architecture/i18nHardcodeBoundary.test.ts`
> - `frontend/src/test/shared/i18n/i18n.test.ts`
> - `frontend/src/test/shared/config/providerSpecs.test.ts`
> - `frontend/src/test/shared/config/configDefaults.test.ts`
> - `test/unit/architecture/test_system_config_contract.py`
> - `test/unit/architecture/test_perception_config_contract.py`
> - `test/unit/architecture/test_remote_error_i18n_contract.py`

---

## 1. 核心职责与非目标（Non-goals）

### 核心职责

1. **统一单代码库适配多端形态**：同一套 React + TypeScript + Vite 前端代码承载 Desktop Tauri、Web Bridge、Android 内嵌 Python、Standalone 浏览器离线（含 Bilibili Toy）以及 LAN / Iroh P2P 远程伴聊五种形态。
2. **严格分层与可插拔边界**：通过 `app -> features -> entities -> shared` 分层与独立隔离模块 `modules/character-visual/`，将业务编排、领域模型、跨端传输、视觉渲染和三语本地化解耦。
3. **声明式表单、主题 Token 与皮肤系统**：以 `SchemaDrivenForm` 消除配置页重复代码；以 CSS Custom Properties + `color-mix(in oklch, ...)` 统一设置中心暗色/亮色派生；以无代码 JSON 皮肤包驱动聊天舞台视觉定制。

### 非目标（Non-goals）

- **前端不直接读写宿主机文件系统或 YAML/SQLite**：桌面与移动端本地持久化必须走 `ShinsekaiPlatform`（HTTP/WS Bridge 或 Tauri IPC），仅 Standalone 浏览器离线模式例外地通过 `shared/platform/standalone/` 使用浏览器 IndexedDB 与 `vfs://`。
- **UI 组件不直接判断底层传输细节**：`features/` 与 `entities/` 不直接拼装 `fetch`、WebSocket URL、桥接 Token 或平台分支，一律经 `getPlatform()` 与 `entities/*/repository.ts` 访问。
- **`modules/character-visual/` 不耦合应用业务**：禁止该渲染模块反向依赖 `app/`、`features/`、`entities/`、`shared/platform/` 或 `shared/desktop/`。

---

## 2. 分层结构与依赖边界

```mermaid
flowchart TD
    Main["main.tsx\n全局错误诊断 + CSS 层序 + avatarFormats 注册"]
    App["app/\nroutes / providers / shell / avatarFormats.ts"]
    Features["features/ (25 个业务域)\nchat-stage / api-settings / character-editor / ..."]
    Entities["entities/ (19 个领域仓储)\nconfig / character / chat / agent / plugin / ..."]
    Modules["modules/character-visual/\n独立多形态形象渲染模块 (仅经 index.ts 暴露)"]
    Shared["shared/\nplatform / ui / theme / i18n / config / desktop / plugin"]

    Main --> App
    App --> Features
    App --> Modules
    Features --> Entities
    Features --> Modules
    Features --> Shared
    Entities --> Shared
    Modules --> Shared
```

| 层级 | 源码路径 | 核心职责与典型内容 | 关键边界约束 |
| --- | --- | --- | --- |
| **App 装配层** | `frontend/src/app/` | `AppRootProviders`（QueryClient、AppState、I18n）、`AppRuntimeProviders`（目录同步、插件加载同步、语言与主题色联动、模式切换清缓存、P2P 自动重连）、路由拆分（`AppWindowRoutes` 将 `/reminders` 独立于主壳，`AppRoutes` 区分 `/settings/*` 与懒加载 `/chat` `/chat-stage`）、响应式外壳（`AppShell`、`TopBar`、`MobileTopAppBar`、`SidebarNav`、`BottomBar`）与唯一形象格式发现根 `avatarFormats.ts`。 | 仅此层可执行 `import.meta.glob` 发现 `modules/character-visual/adapters/*/format.ts`。 |
| **Features 业务层** | `frontend/src/features/` | 25 个独立业务域（`chat-stage`、`api-settings`、`character-editor`、`character-relation`、`template-editor`、`chat-workspace`、`story-generator`、`novel-theater`、`knowledge-manager`、`plugin-manager`、`onboarding`、`mobile-access`、`runtime-mode`、`agent`、`reminders` 等），承载页面状态、表单提交、异步任务交互与控制器编排。 | 通过 `entities/` 与 `shared/` 工作；零硬编码 CJK 文案。 |
| **Entities 领域层** | `frontend/src/entities/` | 19 个领域目录，封装 TanStack Query 仓储钩子、领域类型、序列化与表单 Schema（如 `entities/config/schema.ts`、`llmRoutingSchema.ts`、`llmTierSchema.ts`、`adapterExtraSchema.ts`、`character/useCharacterCatalogSync.ts`、`plugin/usePluginLoadSync.ts`）。 | 禁止导入 `modules/character-visual` 与 `features/`。 |
| **Modules 渲染模块** | `frontend/src/modules/character-visual/` | 多形态形象渲染引擎（静态图片、MP4/WebM、Live2D、MMD、VRM）、口型同步路由（`voiceRoute.ts`、`SpriteMouthMedia`）、过渡视频校正（`TransitionMedia`、`transitionPresentation.ts`）。 | 仅通过 `index.ts` 对外暴露；各格式适配器互相隔离；不得依赖 `app`/`features`/`entities`/`shared/platform`/`shared/desktop`。 |
| **Shared 共享层** | `frontend/src/shared/` | `platform/`（多端适配）、`ui/`（基础控件与 `SchemaDrivenForm`）、`theme/`（Token 与聊天皮肤引擎）、`i18n/`（三语切片与领域标签）、`config/`（SSOT 镜像）、`desktop/`（Tauri/Android 桥接封装）、`plugin/`（插件 Slot/iframe/SDK 桥接）。 | 禁止导入 `modules/character-visual` 与上层业务。 |

---

## 3. 跨端 Platform Adapter 架构（`shared/platform/`）

### 3.1 `ShinsekaiPlatform` 统一契约与运行时路由决策

`frontend/src/shared/platform/types.ts` 定义包含 **24 个领域端口** 的 `ShinsekaiPlatform`（`agent`、`backgrounds`、`effects`、`chat`、`novel`、`story`、`knowledge`、`characterRelation`、`characters`、`config`、`avatarRuntimes`、`modelAssets`、`files`、`logs`、`runtime`、`musicCover`、`plugins`、`mcp`、`perception`、`tasks`、`templates`、`tools`、`remote`、`usage`）。

`getRuntimeTarget()` 解析 `RuntimeTarget = "desktop" | "mobile" | "toy" | "web"`，`getPlatform()` 按如下确定性优先级实例化单例（并在调用 `resetPlatformForModeSwitch()` 时销毁重建并触发 `onPlatformModeChange` 清空 TanStack Query 缓存）：

```mermaid
flowchart TD
    Start["getPlatform() 解析平台实例"]
    Ipc{"存在 window.__SHINSEKAI_IPC__ ?"}
    MobRemote{"target === mobile 且\n已激活 remote-pc ?"}
    UrlParam{"URL 含 ?shinsekai_bridge ?"}
    EnvBase{"存在 VITE_SHINSEKAI_API_BASE ?"}
    Toy{"target === toy ?"}
    WebRemote{"存在有效 remoteBridge ?"}
    Standalone{"isStandaloneRuntimeActive() ?"}
    SameOrigin{"非 dev HTTP/HTTPS 同源 ?"}

    Http["createHttpPlatform(baseUrl, token)\nHTTP + Viewer WS"]
    Stand["createStandalonePlatform({ target })\nIndexedDB + VFS + 浏览器直连 AI"]
    Preview["createBrowserPreviewPlatform()\n纯预览 Mock 回退"]

    Start --> Ipc
    Ipc -- "是" --> Custom["返回注入 IPC 实例"]
    Ipc -- "否" --> MobRemote
    MobRemote -- "是 (优先于 Chaquopy 环回桥)" --> Http
    MobRemote -- "否" --> UrlParam
    UrlParam -- "是 (Desktop Tauri / Android Chaquopy)" --> Http
    UrlParam -- "否" --> EnvBase
    EnvBase -- "是" --> Http
    EnvBase -- "否" --> Toy
    Toy -- "是" --> Stand
    Toy -- "否" --> WebRemote
    WebRemote -- "是" --> Http
    WebRemote -- "否" --> Standalone
    Standalone -- "是" --> Stand
    Standalone -- "否" --> SameOrigin
    SameOrigin -- "是 (Web Bridge)" --> Http
    SameOrigin -- "否" --> Preview
```

> **移动端关键区分**：在 Android 上，本地模式通过 Chaquopy 在 `127.0.0.1:<ephemeral>` 启动真实 Python Bridge，因此 `isStandaloneRuntimeActive()` 为 `false`（传输层走 `createHttpPlatform`），但 `isDesktopOnlyFeaturesHidden()` 仍为 `true`（隐藏桌面专属能力，如本地重型 TTS 服务管理与系统托盘）；一旦切换到 `remote-pc`（Iroh P2P 或 LAN），`remoteBridge` 优先接管传输，同时恢复远端桌面能力入口。

### 3.2 四类适配实现对照

| 适配实现 | 源码位置 | 传输 / 存储机制 | 关键健壮性设计 |
| --- | --- | --- | --- |
| **HTTP + WS Adapter** | `httpPlatform.ts`、`httpTransport.ts`、`slices/*HttpPlatform.ts` | REST（自动注入 `X-Shinsekai-Bridge-Token` 与同源保护的 `bridgeUrl()`）+ 聊天流 Viewer WebSocket。 | `fetchWithStartupRetry()` 针对启动期瞬断最多重试 15 次并与桌面重启锁协作；`waitForTask()` 按 450ms 轮询 `/api/tasks/{id}`；WS 1500ms 握手超时自动退回 1400ms 快照轮询；检测 `seq` 跳号自动补拉快照；`ChatCommandQueue`（容量 32）在 P2P 瞬断时缓冲可重试命令并按 `sessionId`/`eventSeq`/`story.revision` 校验重放。 |
| **Standalone 浏览器离线 Adapter** | `shared/platform/standalone/` | 零依赖 IndexedDB（`shinsekai-standalone-v1`，5 张表：`kv_config`、`sessions`、`turn_nodes`、`compact_checkpoints`、`vfs_blobs`，不可用时自动退回内存 `Map`）+ `vfs://` 虚拟文件注册表。 | 完整内置 `StandaloneSessionStore`、`StandaloneChatTurnDriver`、`compactManager`、`templateGenerator`（消费生成产物 `generatedTemplateLocales.json`）、客户端 `.char`/`.bg`/CCv2/CCv3 包编解码、2 个 LLM + 9 个云端/浏览器 TTS 适配器，以及 Bilibili Toy `ToyCloudCheckpointBridge` 云存档桥。 |
| **Remote PC (LAN / Iroh P2P)** | `p2pConnectionManager.ts`、`p2pConnectionTypes.ts`、`slices/remoteHttpPlatform.ts`、`shared/desktop/p2pApi.ts` | 手机端维护状态机（`idle -> discovering -> connecting -> authenticating -> connected -> reconnecting / peer_offline / auth_revoked`），经 Tauri `p2p_mobile_*` 建链到本地环回代理后复用 `createHttpPlatform`。 | 优先 800ms 局域网直连探活；指数退避重连（`[1,2,4,8,16,30]s` × 5 + 60s 离线探活）；中继路径自动启用 `relayDataSaver`；后台 30s 暂停定时器（Android 开启前台保活服务 `P2pKeepaliveService` 时豁免）。 |
| **Android 原生增强桥** | `shared/desktop/androidNativeBridge.ts`、`p2pAndroidKeepalive.ts` | 封装 `window.ShinsekaiAndroid`（Kotlin `MainActivity.ShinsekaiAndroidBridge`）。 | 提供外部浏览器拉起、P2P 前台保活通知、系统悬浮小桌宠同步（`updateFloatingState` / `showFloatingNow` / `setFloatingAutoOnLeave`）与软键盘高度事件（`shinsekai:keyboard-inset`）。 |

### 用量统计的范围与余额

- 桌面侧栏和手机「聊天管理」「API」「程序设置」顶部打开总用量。主机侧 `GET /api/usage/summary` 省略筛选时包含所有记录，`scope=chat` 由宿主解析当前出场组合，`cast` 只返回指定组合。排除主控，按稳定 ID 去重排序。每次请求写一行，历史未标注请求仅归总账。账号余额仅在总账展示。
- 手填余额是更新时点的可用金额。`spent` 是更新后的扣减额，`totalSpent` 是保留记录中的累计金额。价格缺失分别计数。改填余额不会清空历史或重复扣减。

### 3.3 统一错误处理（`shared/platform/errors.ts`）

后端返回或任务失败的 `errorCode` + `errorParams` 统一包装为 `PlatformRequestError`。前端所有提示框、Toast 与任务进度条通过 `formatPlatformError(error, t)` 将 `errorCode` 映射至 `error.<errorCode>` 三语词条并安全插值（`structuredMessage.ts`），仅在词条缺失时退回 `fallbackMessage`。

---

### 3.4 人物编辑与主控选择

- 人物编辑页与开局主控各自记住本机上次选择，优先按人物 ID 匹配。开局可明确选择「无」，此时不附加自设资料或其显示名。续聊保留会话主控，明确加入出场名单的自设仍是出场角色。启动时移除旧模板中系统生成的背景自设块，不改写模板文件。
- 桌面与手机桥接端通过 `POST /api/characters/deletion-guard` 按 ID 查询、加锁和解锁。密码只用于校验，校验数据独立于人物资料和导出包。确认删除时请求同时带上名字和 ID。删除或恢复默认前检查锁，解锁不触发删除。独立网页模式使用本机 IndexedDB 保存校验数据，加锁和解锁在同一次事务里读取、比对并写入，多个标签页同时操作时只有一个生效。
- 自设删除后，仍带着它的 ID 或旧名字的保存、上传和「恢复默认」一律按「找不到角色」拒绝，不会把它带回来。只有新建一个同名人物才会恢复为默认自设。独立网页模式删除人物时，同时把它从正在编辑的模板和每个已存对话（含对话内保存的开局设置）里移除。

## 4. Schema-Driven 表单与生成规格消费

1. **通用表单原语（`shared/form-schema.ts` + `shared/ui/SchemaDrivenForm.tsx`）**：
   - 支持 11 种字段类型（`checkbox`、`color`、`file`、`integer`、`json`、`number`、`password`、`select`、`text`、`textarea`、`url`）、动态可见性（`visibleWhen`）、动态禁用与禁用原因（`disabledWhen`/`disabledReasonKey`）、动态数值上下界（`NumericBound<T>`）、折叠分组与按字段自定义控件槽（`SchemaFieldControlRenderer<T>`）。
   - 所有文本属性强制使用 `*Key`（`labelKey`、`descriptionKey`、`placeholderKey`、`disabledReasonKey`、`titleKey`、`FormOption.labelKey`），由 `SchemaDrivenForm` 内部经 `useI18n()` 统一翻译。
2. **配置域表单与适配器动态扩展（`entities/config/`）**：
   - `apiConfigFormSchema` 与 `systemConfigFormSchema` 定义主设置表单，配套纯函数 `buildPayloadFromSchema()` 与 `validatePayloadFromSchema()` 实现「一份 Schema 派生默认值、校验与提交载荷」。
   - `adapterExtraSchema.ts` 将后端或插件适配器声明的 `get_config_schema()` 动态转换为 `FormGroupSchema`，使第三方插件无需编写额外 React 表单即可接入 API 设置页。

---

## 5. 主题 Token 体系与无代码聊天皮肤

### 5.1 设置中心主题 Token（`shared/theme/`）

- **单种子色派生**：`appTheme.ts` 仅将单一主题强调色写入 `--theme-accent`（默认 `#d4788e`），`color.css` 借助原生 CSS `light-dark()` 与 `color-mix(in oklch, ...)` 派生全套背景、侧栏、面板、输入框、边框、文字与浮层表面 Token，同时保持语义状态色（`--color-success/warning/danger/info`）稳定且不失对比度。
- **双端尺度令牌**：`tokens.css` 明确划分桌面端尺度（`--desktop-space-*`、`--desktop-text-*`、`--shell-sidebar-width: 232px`、`--settings-content-max-width: 1120px`）与 Android M3 移动端尺度（`--mobile-space-*`、`--mobile-text-*`、`--mobile-stage-*`），页面只消费 Token，不硬编码像素色值。

### 5.2 声明式聊天舞台皮肤（`shared/theme/chatTheme.ts` + `sdk/chat_ui_theme/`）

- **无代码安全模型**：聊天皮肤由纯 JSON `theme.json`（`CHAT_THEME_SCHEMA = 1`）加受限静态资源（图片 / 字体 / 音频）构成，禁止任意 JS 或危险 CSS（如非法 `url()`、布局逃逸属性），前后端分别由 `chat-theme/sanitize.ts` 与 `sdk/chat_ui_theme/validator.py` 双重校验。
- **7 套内置皮肤**：`builtinChatThemes.ts` 直接打包 `assets/chat_ui_themes/*/theme.json`（`windborne-adventure`、`neon-night-city`、`raging-loop-simple`、`gemini-hydrogen-starglass`、`spiritron-command`、`kachou-fuugetsu`、`werewolf-mystery`），默认皮肤为 `windborne-adventure`。
- **分档自适应覆写**：皮肤通过 `tiers` 字段针对 5 个窗口档位（`roomy`、`standard`、`compact`、`tiny`、`phone`）微调布局、9-slice 边框图（`FrameVisualBlock`）、停靠定位（`ElementPlacement`）与打字机速率，由 `resolveChatTheme()` 编译为受控 CSS 变量与 `@font-face` 声明。

---

## 6. 全栈前端 i18n（`shared/i18n/`）

- **18 个顶层域切片**：`messages/{zh_CN,en,ja}.ts` 各聚合 18 个域切片（`shell`、`settings`、`llmRouting`、`chat`、`perception`、`character`、`relation`、`sprites`、`novel`、`story`、`knowledge`、`agent`、`plugins`、`workspace`、`onboarding`、`operations`、`platform`、`remote`；其中 `chat` 与 `settings` 在磁盘上进一步拆分子切片文件，每语种共 24 个 `.ts` 文件），通过 TypeScript 类型 `NoDuplicateMessageSliceKeys` 在编译期杜绝跨切片重名键，并由 `i18n.test.ts` 在测试期强制三语键集与 `{param}` 占位符 100% 对齐。
- **零硬编码 CJK**：`i18nHardcodeBoundary.test.ts` 的遗留豁免清单 `LOCKED_FRONTEND_CJK_ALLOWLIST` 已清零（`[]`）。
- **持久化枚举展示映射**：内部存储枚举键（如 `"硅基流动"`、`"透明场景"`、`"默认"`、自设默认名 `"自设"`）保持存储不变，展示层统一通过 `shared/i18n/domainLabels.ts` 转为当前语言标签。

---

## 7. 独立多形态形象模块（`modules/character-visual/`）

`modules/character-visual/` 采用**微内核 + 懒加载格式适配器**架构，受 `characterVisualBoundaries.test.ts` 严格 AST 守卫：

1. **统一注册表与渲染入口**：仅 `app/avatarFormats.ts` 通过 `import.meta.glob` 注册 3 个动态模型格式描述器（`l2d`、`mmd`、`vrm`），所有静态图片与 MP4/WebM 视频由内置 `StaticVisual` 承载（`STATIC_AVATAR_TYPE = "static"`）。各格式 `format.ts` 严禁同步导入重型 3D/Live2D 引擎，必须经 `format.load()` 按需懒加载（BabylonJS / Three.js / Cubism SDK）。
2. **跨格式统一语音与口型路由**：`voiceRoute.ts`（`routeAvatarVoice`、`routeAvatarSpeechEvent`）同时驱动 3D/Live2D `AvatarSession`（`setSpeechLevel`/`setMouthOpen`）与静态/视频立绘口型补丁叠加层（`SpriteMouthMedia` + `spriteMouthMath.ts`，通过 `requestVideoFrameCallback` 追踪帧时间戳并结合 65ms 迟滞平滑切换 `closed`/`half`/`open` 补丁）。
3. **平滑过渡校正**：`TransitionMedia` 与 `transitionPresentation.ts` 支持预生成桥接过渡视频，并基于首尾帧对齐参数在 `[0, 1]` 进度区间动态插值缩放（`[0.88, 1.12]`）、水平/垂直偏移（`[-0.08, 0.08]`，结合透明边界裁剪 `measureAlphaHorizontalBounds`）与亮度（`[0.85, 1.18]`），缺失过渡视频或开启减弱动态效果时平滑退回 160ms 淡入淡出。

---

## 8. 必须复用的既有抽象 & 常见反模式（Do / Don't）

### 必须复用（Do）

- **跨端调用**：一律经 `entities/*/repository.ts` 或 `getPlatform()` 访问数据，不绕过 `ShinsekaiPlatform` 直连 `fetch`。
- **配置表单与验证**：复用 `SchemaDrivenForm` + `entities/config/schema.ts` + `adapterExtraSchema.ts`，不要为单个 Provider 手写重复输入布局。
- **错误与任务消息**：使用 `formatPlatformError(error, t)` 与 `resolveStructuredMessage()` 渲染后端错误与进度快照。
- **本地化标签**：使用 `useI18n()` 与 `shared/i18n/domainLabels.ts`，所有新增文案同步写入 `zh_CN` / `en` / `ja` 对应域切片。
- **形象渲染与口型驱动**：外部页面仅从 `frontend/src/modules/character-visual`（`index.ts`）导入组件与 `routeAvatarVoice`。

### 常见反模式（Don't）

- **不要**在 `features/`、`entities/` 或 `shared/` 中硬编码中文/日文 UI 文案，或私自新建独立翻译映射。
- **不要**直接从 `modules/character-visual/adapters/*` 导入具体格式适配器，或在 `modules/character-visual/` 中引用 `shared/platform` / `entities/` / `features/`。
- **不要**在组件中直接拼接 `?shinsekai_bridge_token=` 或硬编码 `127.0.0.1:8787`；媒体和 API URL 必须经 `resolvePlatformHttpUrl()` / `bridgeUrl()` 解析以兼容 P2P 环回代理与 Android 内嵌桥。
- **不要**在页面 CSS 中写死十六进制主背景或文字色值（打破亮/暗主题与主题色派生），应引用 `shared/theme/color.css` 与 `tokens.css` 中的 CSS 变量。
- **不要**用 `isStandaloneRuntimeActive()` 判断是否隐藏桌面功能（会误伤 Android 内嵌 Python 模式），隐藏桌面专属入口应使用 `isDesktopOnlyFeaturesHidden()`。

---

## 9. 相关文档

- [全局系统架构总览](SYSTEM_ARCHITECTURE_OVERVIEW_zh-CN.md)
- [配置模型、Provider 规格与适配器注册体系](CONFIG_AND_PROVIDER_SPECS_zh-CN.md)
- [Bridge 传输层、桌面壳与远程访问设计](BRIDGE_DESKTOP_AND_REMOTE_ACCESS_zh-CN.md)
- [聊天舞台、互动能力与伴聊子系统](../chat/CHAT_STAGE_AND_COMPANION_DESIGN_zh-CN.md)
- [多形态角色高层设计与协作契约](../avatar/CHARACTER_AVATAR_HIGH_LEVEL_DESIGN_zh-CN.md)
- [界面样式规范](UI_STYLE_GUIDE_zh-CN.md) · [设计标准（`design.md`）](../../design.md)
