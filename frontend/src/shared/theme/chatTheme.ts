// chat_ui 主题 mod 系统 —— 令牌 + 资源主题契约（无可执行代码）。

export type { ChatStageStyle } from "./chatChromeTheme";
export {
  CHAT_THEME_SCHEMA,
  DEFAULT_CHAT_THEME_ID,
  DEFAULT_TYPEWRITER_CPS,
  type ChatThemeAiMode,
  type ChatThemeAssetEntry,
  type ChatThemeAssetKind,
  type ChatThemeControlArtwork,
  type ChatThemeExportResult,
  type ChatThemeFontFace,
  type ChatThemeManifest,
  type ChatThemeAnchor,
  type ChatThemeElementBlock,
  type ChatThemeSummary,
  type ChatThemeTierKey,
  type ChatThemeTokens,
  type ElementLayout,
  type ElementMotion,
  type FrameVisualBlock,
  type GenerateChatThemeInput,
  type GenerateChatThemeResult,
  type NineSlice,
  type ResolvedChatTheme,
  type SaveChatThemeInput,
  type VisualBlock,
} from "./chat-theme/types";
export { chatThemeDisplayName, resolveChatTheme } from "./chat-theme/resolveChatTheme";
