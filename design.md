# Shinsekai Design Standard（前端设计规范入口）

> **权威规范单一入口**：本文为仓库根目录快速索引，完整视觉 Token、双模式 Material 3 规则与组件规范已统一收口至 [`docs/architecture/UI_STYLE_GUIDE_zh-CN.md`](docs/architecture/UI_STYLE_GUIDE_zh-CN.md)；前端分层与跨端适配架构见 [`docs/architecture/FRONTEND_ARCHITECTURE_zh-CN.md`](docs/architecture/FRONTEND_ARCHITECTURE_zh-CN.md)；聊天舞台无代码皮肤规范见 [`docs/guides/CHAT_UI_THEME_GUIDE_zh-CN.md`](docs/guides/CHAT_UI_THEME_GUIDE_zh-CN.md)。

---

## 1. 核心原则摘要

1. **双体验与作用域严格隔离**：
   - **设置中心（`.app-shell` / `.dialog`）**：工具型高密度界面，遵循统一桌面/移动端的 **Material 3 Flagship 设计体系**，支持 **亮色 / 暗色双模式**（`color-scheme: light dark` + `:root[data-color-scheme]`），由单一主题强调色 `--theme-accent`（默认 `#d4788e`，定义于 `frontend/src/shared/theme/appTheme.ts` 与 `color.css`）经 `light-dark()` + `color-mix(in oklch/oklab, ...)` 自动派生所有表面、边框与交互态。
   - **聊天舞台（`.chat-stage`）**：以角色立绘/模型、背景、CG、对白与选项为视觉焦点，由声明式 JSON 皮肤（`sdk/chat_ui_theme/` + `frontend/src/shared/theme/chatTheme.ts`）驱动，不受设置中心 M3 样式污染。
2. **技术栈与分层红线**：
   - 统一采用 React 18 + TypeScript + Vite + Tauri 2 + 原生 CSS 分层与 CSS Custom Properties + `lucide-react` + TanStack Query + React Router；不引入 Tailwind 或 Electron。
   - 严格遵循 `app -> features -> entities -> shared` 及隔离模块 `modules/character-visual/` 边界，业务逻辑与存储访问不写入展示组件。
3. **表单、多语言与可访问性**：
   - 配置类表单统一复用 `SchemaDrivenForm`（`frontend/src/shared/ui/SchemaDrivenForm.tsx`）与 `entities/config/schema.ts`。
   - 所有界面文案与错误提示必须接入 `frontend/src/shared/i18n/messages/{zh_CN,en,ja}/` 三语字典（零未迁移硬编码 CJK）。
   - 必须保证亮/暗双模式与不同 `--theme-accent` 下的对比度、`:focus-visible` 键盘焦点态、窄窗滚动可用性以及 `@media (prefers-reduced-motion: reduce)` 降级。

---

## 2. 文档分工索引

| 你需要查阅的内容 | 唯一权威文档 |
| --- | --- |
| 颜色 Token、双模式 Material 3、按钮/导航几何、字体、无障碍与新页面验收清单 | [`docs/architecture/UI_STYLE_GUIDE_zh-CN.md`](docs/architecture/UI_STYLE_GUIDE_zh-CN.md) |
| 前端目录分层、Platform Adapter（HTTP/Standalone/Mobile/P2P）、SchemaDrivenForm、i18n 与 `modules/character-visual/` | [`docs/architecture/FRONTEND_ARCHITECTURE_zh-CN.md`](docs/architecture/FRONTEND_ARCHITECTURE_zh-CN.md) |
| 聊天舞台 12 槽位图层、响应式档位、小桌宠、回放与导出 | [`docs/chat/CHAT_STAGE_AND_COMPANION_DESIGN_zh-CN.md`](docs/chat/CHAT_STAGE_AND_COMPANION_DESIGN_zh-CN.md) |
| 聊天舞台 `theme.json` 皮肤包字段白名单、校验与打包 | [`docs/guides/CHAT_UI_THEME_GUIDE_zh-CN.md`](docs/guides/CHAT_UI_THEME_GUIDE_zh-CN.md) |
