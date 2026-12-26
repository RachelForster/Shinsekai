# Shinsekai 界面视觉与样式规范（UI Design System）

> **状态**：生效（现行前端设计系统与样式规范唯一基准；根目录 [`design.md`](../../design.md) 为入口摘要并指向本文）
> **对应源码目录**：`frontend/src/shared/theme/`、`frontend/src/shared/ui/`、`frontend/src/app/shell/`（`desktop-adapt.css`、`mobile-adapt.css`、`mobile-*-adapt.css`、`shell.css`）、`sdk/chat_ui_theme/`
> **单一事实源（SSOT）**：
> - 亮/暗双模式与单种子色 OKLCH/OKLAB 派生：`frontend/src/shared/theme/color.css`、`appTheme.ts`（`DEFAULT_THEME_COLOR = "#d4788e"`）
> - 间距、圆角、字号与布局尺度：`frontend/src/shared/theme/tokens.css`、`typography.css`
> - Material 3 桌面/移动适配皮肤：`frontend/src/app/shell/desktop-adapt.css`、`mobile-adapt.css`
> - 聊天舞台无代码皮肤契约：`sdk/chat_ui_theme/schema.py`、`frontend/src/shared/theme/chatTheme.ts`
> **关联架构守卫测试**：`frontend/src/test/architecture/i18nHardcodeBoundary.test.ts`、`frontend/src/test/shared/theme/`

---

## 1. 核心定位与非目标（Non-goals）

### 核心定位

Shinsekai 前端同时承载两类风格截然不同但共享底座的体验，由 CSS 作用域严格隔离：

1. **设置中心与工作台（`.app-shell`、`.dialog` 等）**：采用统一跨端（Desktop + Android）的 **Material 3 Flagship 设计语言**，支持 **亮色、暮色、暗色三套外观**（`color-scheme: light dark` + `:root[data-color-scheme="light"|"dark"]`；暮色是暗色加 `data-color-palette="dusk"`，见 3.1），由单一可自定义强调色种子 `--theme-accent` 通过原生 CSS `light-dark()` 与 `color-mix(in oklch/oklab, ...)` 自动派生全部层级表面色、边框与交互态。
2. **聊天演出舞台（`.chat-stage`）**：以角色立绘/模型、背景、CG、对白与选项为视觉主体；样式完全由声明式 JSON 皮肤（`chatTheme.ts` + `assets/chat_ui_themes/*/theme.json`）独立驱动，**不受设置中心 M3 表面样式污染**。

### 非目标（Non-goals）

- **不回退到旧 PyDracula 暗色硬编码体系**：不再使用早期静态十六进制配色（如旧 `#282c34` / `#bd93f9` / `#ff79c6`）或硬编码仅暗色/仅浅色假设。
- **不引入 Tailwind 或 Electron 依赖**：技术栈锁定为 React 18 + TypeScript + Vite + 原生 CSS 分层与 CSS Custom Properties + `lucide-react` + Tauri 2。
- **不让聊天皮肤破坏布局稳定性**：皮肤包仅允许修改白名单内的视觉变量与受控布局参数，禁止任意 JS 与破坏响应式缩放的 CSS 声明。

---

## 2. CSS 分层与作用域隔离

```mermaid
flowchart LR
    Seed["appTheme.ts\napplyThemeColor() -> --theme-accent (#d4788e)"]
    Base["shared/theme/\ntokens.css -> color.css -> typography.css -> global.css -> settings-base.css"]
    Shell["app/shell/\nshell.css + desktop-adapt.css + mobile-*-adapt.css\n作用域锁定 :is(.app-shell, .dialog, ...)"]
    Stage["features/chat-stage/ + shared/theme/chat-theme/\nresolveChatTheme() -> .chat-stage 独立 CSS 变量"]

    Seed --> Base
    Base --> Shell
    Base -. "仅共享基础重置与字阶" .-> Stage
```

| 层次 | 关键文件 | 职责边界 |
| --- | --- | --- |
| **基础 Token 层** | `shared/theme/tokens.css`、`color.css`、`typography.css`、`global.css`、`settings-base.css` | 定义全局颜色派生、语义状态色（`--color-success` / `warning` / `danger` / `info`）、桌面尺度（`--desktop-space-*`、`--desktop-text-*`、`--shell-sidebar-width: 232px`、`--settings-content-max-width: 1120px`）、移动端 M3 尺度（`--mobile-space-*`、`--mobile-text-*`、`--mobile-stage-*`）与 `[data-density="compact"]`。 |
| **设置中心 M3 适配层** | `app/shell/desktop-adapt.css`、`mobile-adapt.css`、`mobile-{actions,lists,pages,shell,surfaces}-adapt.css` | 实现 Pure White / Velvet Graphite 三级 OKLAB 表面层次（`--m3-bg-canvas`、`--m3-card-bg`、`--m3-surface-container*`）、胶囊形按钮（`--m3-shape-full: 9999px`）、圆角卡片（`--m3-shape-card-desktop: 18px`）与移动端底部导航栏。严格限定作用域，不泄露至 `.chat-stage`。 |
| **共享组件库** | `shared/ui/` | 提供统一 `Button`、`IconButton`、`AsyncButton`、`DangerButton`、`SegmentedTabs`、`SchemaDrivenForm`、`Dialog`、`Toast`、`EmptyState`、`TaskProgress` 等原语。 |
| **舞台皮肤层** | `shared/theme/chatTheme.ts`、`chat-theme/*`、`builtinChatThemes.ts` | 将 7 套内置皮肤或用户自定义 `theme.json` 编译为 `.chat-stage` 局部 CSS 变量、9-slice 边框图、`@font-face` 与分档（`roomy`/`standard`/`compact`/`tiny`/`phone`）覆写。详细皮肤制作见 [`../guides/CHAT_UI_THEME_GUIDE_zh-CN.md`](../guides/CHAT_UI_THEME_GUIDE_zh-CN.md)。 |

---

## 3. 核心视觉与交互约束

### 3.1 色彩与双模式可读性

- **唯一强调色种子**：默认 `--theme-accent: #d4788e`（`shared/theme/appTheme.ts`），用户可在系统设置中自由更换；所有页面背景、侧栏、卡片、选中项与边框均通过 `light-dark()` + `color-mix()` 自动适配，**禁止**在页面 CSS 中写死主背景或主文字的绝对色值。
- **三套外观**：选择由 `shared/theme/colorScheme.ts` 保存和切换（`light` / `dusk` / `dark` / `clock`；没选过就是跟随系统，跟随系统不会出现暮色；`clock` 是 6 点亮色、17 点暮色、21 点暗色）。页面和插件只会看到 `data-color-scheme="light"|"dark"`，暮色只在 `shared/theme/dusk.css` 里换掉表面色、文字色和强调色角色，新页面用 Token 就自动支持。暮色自带淡紫强调色，用户自己选过强调色时用用户的。选择控件是 `shared/ui/AppearancePicker`，看板娘是 `shared/ui/Mascot`（暮色有自己的一位）。
- **语义色独立**：危险、成功、警告、提示操作保持独立语义 Token（`--color-danger` 等），不随用户更换主题强调色而丧失警示语义；破坏性操作必须配合确认弹窗，不得仅靠颜色传达风险。
- **对比度验证**：调整或新增自定义控件时，需同时保证亮色、暮色与暗色、极浅与极深强调色、禁用态与 `:focus-visible` 键盘焦点态清晰可辨。

### 3.2 控件几何与动效

- **按钮形态**：常规文本按钮采用胶囊形（Stadium Pill，`border-radius: var(--m3-shape-full)`），纯图标按钮采用圆形；悬停提供轻度表面提亮或状态层叠加，按下提供轻微反馈，支持 `disabled`、`loading`、`focus-visible` 与 `tooltip`。
- **导航与信息层级**：设置中心采用固定壳 `AppShell`（桌面端 `SidebarNav + TopBar + ContentOutlet + BottomBar`；移动端切换为 `MobileTopAppBar` 与 `MobileBottomNav` 四个标签，详见 [前端架构 5.3](FRONTEND_ARCHITECTURE_zh-CN.md)）；同功能子页优先使用 `SegmentedTabs` 而非多层嵌套标签页；避免无意义的嵌套卡片与营销式装饰元素。
- **减弱动态效果**：尊重 `@media (prefers-reduced-motion: reduce)`，在该偏好下取消过渡缩放/位移动画（立绘过渡亦退回静态/短切换）。

### 3.3 布局、字体与可访问性

- **可滚动与窗口缩放**：页面主内容置于可滚动容器，窄窗下不得裁切按钮文字或隐藏关键操作；控件最小点击区域不低于 `32px`（主要操作 `>= 36px`）。
- **字体栈**：遵循 `shared/theme/typography.css`（`--font-settings` 与 `--font-chat`），不在单页面随意覆写中文字体；聊天对白字号随舞台自动缩放策略（`dialogViewportLayout.ts`）变化，行高保持宽松可读。
- **异步与反馈规范**：耗时操作通过 TanStack Query `useMutation` 或后端任务进度（`TaskProgress`）呈现明确 `loading / success / failure / empty / disabled` 状态；常规成功用 Toast，校验失败或高风险操作用 `Dialog` / `AlertDialog`。
- **图标与文案**：优先使用 `lucide-react`，图标按钮必须提供可翻译的 `tooltip` / `aria-label`；所有可见文案必须走 `shared/i18n/` 三语切片，按钮使用明确动词。

---

## 4. 必须复用的既有抽象 & 常见反模式（Do / Don't）

### 必须复用（Do）

- **基础控件与表单**：优先复用 `frontend/src/shared/ui/` 控件与 `SchemaDrivenForm`。
- **颜色与尺度变量**：统一引用 `shared/theme/color.css`、`tokens.css` 及 M3 语义变量。
- **聊天皮肤扩展**：遵循 `sdk/chat_ui_theme/schema.py` 白名单并通过 `resolveChatTheme()` 注入，使用 `python -m sdk.chat_ui_theme validate` 校验皮肤包。

### 常见反模式（Don't）

- **不要**在 `features/` CSS 中硬编码暗色或浅色十六进制背景色，导致切换亮/暗模式或更换 `--theme-accent` 时出现对比度崩坏。
- **不要**用通用全局选择器（如无作用域限制的 `button {}`、`input {}`）覆盖样式，避免污染 `.chat-stage` 舞台皮肤或插件 iframe 外壳。
- **不要**让插件 UI 直接修改全局 CSS 或替换 `AppShell`；插件页面和区块必须经 `sdk/ui_extensions.py` 与 `sdk/stage_layers.py` 声明式接入固定 Slot。
- **不要**在小屏幕上通过 `display: none` 隐藏关键操作按钮来解决拥挤，应使用响应断点与移动端抽屉/子页（如 `MobileStagePage`）。

---

## 5. 新页面与样式改造验收清单

- [ ] 在亮色、暮色、暗色三套外观、以及不同 `--theme-accent` 种子色下文字与控件对比度均正常。
- [ ] 未向 `.chat-stage` 泄露设置中心样式，且尊重 `prefers-reduced-motion: reduce`。
- [ ] 具备完整的 `loading`、`success`、`failure`、`empty`、`disabled` 与 `:focus-visible` 交互态。
- [ ] 小窗口与移动端视口下可正常滚动操作，不截断关键文案或控件。
- [ ] 所有界面文案、错误提示与按钮 tooltip 均已接入 `shared/i18n/` 三语字典。
- [ ] 业务逻辑与持久化均位于 `entities/` 与 `shared/platform/`，未写进展示组件。

---

## 6. 相关文档

- [根目录设计规范入口（`design.md`）](../../design.md)
- [前端与跨端 Platform Adapter 架构](FRONTEND_ARCHITECTURE_zh-CN.md)
- [聊天舞台、互动能力与伴聊子系统](../chat/CHAT_STAGE_AND_COMPANION_DESIGN_zh-CN.md)
- [聊天皮肤定义与制作指南](../guides/CHAT_UI_THEME_GUIDE_zh-CN.md)
