import type { ChatStageStyle } from "../chatChromeTheme";
import {
  resolveDialogTokens,
  resolveInputAndSendTokens,
  resolveOptionsTokens,
  resolveToolbarAndNameTokens,
} from "./resolveBlocks";
import {
  CHAT_THEME_TIER_KEYS,
  mergeTierTokens,
  resolveDecorTokens,
  resolveLayoutAndMotionTokens,
  styleOverlay,
} from "./resolveLayout";
import { resolveStatusTokens } from "./resolveStatusBlocks";
import { clampNumber, isSafeCssValue, quotedFontFamily, resolveThemeAssetUrl, setFloatVar } from "./sanitize";
import {
  DEFAULT_TYPEWRITER_CPS,
  type ChatThemeManifest,
  type ChatThemeSummary,
  type ChatThemeTokens,
  type ResolvedChatTheme,
} from "./types";

function resolveTokenStyle(
  tokens: ChatThemeTokens,
  assetUrl: (rel: string) => string,
  controlArtwork: NonNullable<ResolvedChatTheme["controlArtwork"]>,
): ChatStageStyle {
  const style: ChatStageStyle = {};
  style["--chat-send-icon-opacity"] = "1";
  style["--chat-input-microphone-icon-opacity"] = "1";

  if (isSafeCssValue(tokens.global?.themeColor)) {
    style["--chat-theme-color"] = tokens.global.themeColor;
  }
  if (isSafeCssValue(tokens.global?.surfaceColor)) {
    style["--chat-stage-surface"] = tokens.global.surfaceColor;
  }
  if (typeof tokens.global?.fontFamily === "string") {
    const fontFamily = quotedFontFamily(tokens.global.fontFamily);
    if (fontFamily) {
      style["--font-chat"] = fontFamily;
    }
  }
  setFloatVar(style, "--chat-stage-scrim-opacity", tokens.global?.scrimOpacity, 1, 0, 1, 2);

  resolveDialogTokens(style, tokens, assetUrl);
  resolveOptionsTokens(style, tokens, assetUrl);
  resolveInputAndSendTokens(style, tokens, assetUrl, controlArtwork);
  resolveToolbarAndNameTokens(style, tokens, assetUrl);
  resolveStatusTokens(style, tokens);
  resolveLayoutAndMotionTokens(style, tokens);
  resolveDecorTokens(style, tokens, assetUrl);
  return style;
}

/**
 * manifest + 资源 URL 解析器 → CSS 变量 / 字体 / 打字机参数。
 *
 * @param manifest 主题清单
 * @param assetUrl 把主题目录内相对路径解析为可访问 URL 的函数（如 rel => `${apiBase}/api/media?path=...`）
 */
export function resolveChatTheme(manifest: ChatThemeManifest, assetUrl: (rel: string) => string): ResolvedChatTheme {
  const tokens = manifest.tokens ?? {};
  const controlArtwork: NonNullable<ResolvedChatTheme["controlArtwork"]> = {};
  const style = resolveTokenStyle(tokens, assetUrl, controlArtwork);
  const tierStyles: NonNullable<ResolvedChatTheme["tierStyles"]> = {};
  const tierControlArtwork: NonNullable<ResolvedChatTheme["tierControlArtwork"]> = {};
  for (const tier of CHAT_THEME_TIER_KEYS) {
    const merged = mergeTierTokens(tokens, tier);
    if (merged) {
      // A tier may bring its own send or microphone picture, which has to load like the base one.
      const artwork: NonNullable<ResolvedChatTheme["controlArtwork"]> = {};
      tierStyles[tier] = styleOverlay(style, resolveTokenStyle(merged, assetUrl, artwork));
      tierControlArtwork[tier] = artwork;
    }
  }

  const fontFaces = (tokens.fonts ?? [])
    .map((font) => {
      const family = typeof font.family === "string" ? quotedFontFamily(font.family) : "";
      const src = resolveThemeAssetUrl(font.src, assetUrl);
      if (!family || !src) {
        return "";
      }
      const declarations = [`font-family: ${family};`, `src: url("${src}");`, `font-display: swap;`];
      if (isSafeCssValue(font.weight)) {
        declarations.push(`font-weight: ${font.weight.trim()};`);
      }
      if (isSafeCssValue(font.style)) {
        declarations.push(`font-style: ${font.style.trim()};`);
      }
      return `@font-face { ${declarations.join(" ")} }`;
    })
    .filter(Boolean)
    .join("\n");

  const typewriter = {
    cps: clampNumber(tokens.typewriter?.cps, DEFAULT_TYPEWRITER_CPS, 1, 200),
    soundUrl: resolveThemeAssetUrl(tokens.typewriter?.sound, assetUrl) || undefined,
  };

  return { style, fontFaces, typewriter, controlArtwork, tierControlArtwork, tierStyles };
}

/** 选择 manifest 名称的本地化文本，缺失时回退 id。 */
export function chatThemeDisplayName(
  theme: Pick<ChatThemeManifest, "id" | "name"> | ChatThemeSummary,
  language: string,
): string {
  return theme.name?.[language] ?? theme.name?.zh_CN ?? theme.name?.en ?? theme.id;
}
