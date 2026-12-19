import type { CSSProperties } from "react";

/**
 * Dialog / name text styling shared by the live chat stage and the theme customizer preview.
 *
 * Themes only publish `--chat-*-theme-*` variables; the stylesheet reads the `--chat-*-runtime-*` /
 * `--chat-dialog-text-align` variables produced here. Every surface that renders a themed stage must apply
 * {@link chatStageRuntimeTextStyle} on top of the resolved theme style, otherwise theme text alignment,
 * size and weight silently fall back to the stylesheet defaults.
 */
export const chatStageTextDirections = ["ltr", "rtl"] as const;
export const chatStageTextAlignments = ["left", "center", "right", "justify"] as const;

export type ChatStageTextDirection = (typeof chatStageTextDirections)[number];
export type ChatStageTextAlign = (typeof chatStageTextAlignments)[number];

export interface ChatStageTextStyleConfig {
  color: string;
  fontFamily: string;
  fontSize: number;
  bold: boolean;
  boldOverride?: boolean;
  align?: ChatStageTextAlign;
  alignOverride?: boolean;
  direction?: ChatStageTextDirection;
}

export type ChatStageTextStyleTarget = "nameText" | "dialogText";
export type ChatStageTextStylePatch = Partial<ChatStageTextStyleConfig>;

export interface ChatStageRuntimeTextConfig {
  dialogText: ChatStageTextStyleConfig;
  nameText: ChatStageTextStyleConfig;
}

export const defaultChatStageRuntimeTextConfig: Readonly<ChatStageRuntimeTextConfig> = {
  dialogText: {
    align: "center",
    bold: false,
    color: "#f7f1f0",
    direction: "ltr",
    fontFamily: "",
    fontSize: 17,
  },
  nameText: {
    bold: true,
    color: "#fff6f4",
    fontFamily: "",
    fontSize: 15,
  },
};

export function sanitizeRuntimeColor(value: unknown, fallback: string) {
  if (typeof value !== "string") {
    return fallback;
  }
  const trimmed = value.trim();
  return /^#[\da-f]{6}$/i.test(trimmed) ? trimmed : fallback;
}

function runtimeTextColor(value: string, fallback: string, themeVariable: string) {
  return value === fallback ? `var(${themeVariable}, ${fallback})` : value;
}

function runtimeTextFontFamily(value: string, themeVariable: string) {
  return value || `var(${themeVariable}, var(--font-chat))`;
}

function runtimeTextFontSize(value: number, fallback: number, themeVariable: string) {
  return value === fallback ? `var(${themeVariable}, ${fallback}px)` : `${value}px`;
}

function runtimeTextFontWeight(
  value: boolean,
  fallback: boolean,
  themeVariable: string,
  activeWeight: string,
  inactiveWeight: string,
  override?: boolean,
) {
  return !override && value === fallback
    ? `var(${themeVariable}, ${fallback ? activeWeight : inactiveWeight})`
    : value
      ? activeWeight
      : inactiveWeight;
}

function runtimeTextBoldIsExplicit(config: ChatStageTextStyleConfig, fallback: ChatStageTextStyleConfig) {
  return config.boldOverride === true || config.bold !== fallback.bold;
}

function runtimeTextAlignIsExplicit(config: ChatStageTextStyleConfig, fallback: ChatStageTextStyleConfig) {
  return config.alignOverride === true || config.align !== fallback.align;
}

function themeStyleString(themeStyle: CSSProperties, name: `--${string}`) {
  const value = (themeStyle as Record<string, unknown>)[name];
  return typeof value === "string" ? value.trim() : "";
}

function runtimeThemeTextAlign(themeStyle: CSSProperties, fallback: ChatStageTextAlign) {
  const value = themeStyleString(themeStyle, "--chat-dialog-text-theme-align") as ChatStageTextAlign;
  return chatStageTextAlignments.includes(value) ? value : fallback;
}

function runtimeThemeFontSize(themeStyle: CSSProperties, name: `--${string}`, fallback: number) {
  const value = themeStyleString(themeStyle, name);
  const match = value.match(/^(\d+(?:\.\d+)?)px$/);
  return match ? Math.round(Math.min(96, Math.max(1, Number(match[1])))) : fallback;
}

function runtimeThemeBold(themeStyle: CSSProperties, name: `--${string}`, fallback: boolean) {
  const value = themeStyleString(themeStyle, name);
  if (!value) {
    return fallback;
  }
  const weight = Number(value);
  return Number.isFinite(weight) ? weight >= 600 : fallback;
}

export function effectiveChatStageTextStyle(
  config: ChatStageTextStyleConfig,
  fallback: ChatStageTextStyleConfig,
  themeStyle: CSSProperties,
  target: ChatStageTextStyleTarget,
): ChatStageTextStyleConfig {
  const dialog = target === "dialogText";
  const colorVar = dialog ? "--chat-dialog-text-theme-color" : "--chat-name-theme-color";
  const familyVar = dialog ? "--chat-dialog-text-theme-font-family" : "--chat-name-theme-font-family";
  const sizeVar = dialog ? "--chat-dialog-text-theme-font-size" : "--chat-name-theme-font-size";
  const weightVar = dialog ? "--chat-dialog-text-theme-font-weight" : "--chat-name-theme-font-weight";
  const themeColor = sanitizeRuntimeColor(themeStyleString(themeStyle, colorVar), fallback.color);
  const themeFontFamily = themeStyleString(themeStyle, familyVar) || themeStyleString(themeStyle, "--font-chat");
  const explicitBold = runtimeTextBoldIsExplicit(config, fallback);
  const explicitAlign = runtimeTextAlignIsExplicit(config, fallback);
  const next: ChatStageTextStyleConfig = {
    alignOverride: config.alignOverride,
    bold: explicitBold ? config.bold : runtimeThemeBold(themeStyle, weightVar, fallback.bold),
    boldOverride: config.boldOverride,
    color: config.color === fallback.color ? themeColor : config.color,
    fontFamily: config.fontFamily || themeFontFamily,
    fontSize:
      config.fontSize === fallback.fontSize
        ? runtimeThemeFontSize(themeStyle, sizeVar, fallback.fontSize)
        : config.fontSize,
  };
  if (fallback.align) {
    next.align = explicitAlign ? (config.align ?? fallback.align) : runtimeThemeTextAlign(themeStyle, fallback.align);
  }
  if (fallback.direction) {
    next.direction = config.direction ?? fallback.direction;
  }
  return next;
}

/**
 * CSS variables that bind dialog / name text to the user's runtime overrides, falling back to the active
 * theme's `--chat-*-theme-*` variables. Pass the defaults (no overrides) to render a theme exactly as the
 * stage would show it out of the box, e.g. in the theme customizer preview.
 */
export function chatStageRuntimeTextStyle(
  config: ChatStageRuntimeTextConfig = defaultChatStageRuntimeTextConfig,
): Record<`--${string}`, string> {
  const { dialogText: dialogFallback, nameText: nameFallback } = defaultChatStageRuntimeTextConfig;
  const { dialogText, nameText } = config;
  return {
    "--chat-dialog-text-runtime-color": runtimeTextColor(
      dialogText.color,
      dialogFallback.color,
      "--chat-dialog-text-theme-color",
    ),
    "--chat-dialog-text-runtime-font-family": runtimeTextFontFamily(
      dialogText.fontFamily,
      "--chat-dialog-text-theme-font-family",
    ),
    "--chat-dialog-text-runtime-font-size": runtimeTextFontSize(
      dialogText.fontSize,
      dialogFallback.fontSize,
      "--chat-dialog-text-theme-font-size",
    ),
    "--chat-dialog-text-runtime-font-weight": runtimeTextFontWeight(
      dialogText.bold,
      dialogFallback.bold,
      "--chat-dialog-text-theme-font-weight",
      "700",
      "400",
      runtimeTextBoldIsExplicit(dialogText, dialogFallback),
    ),
    "--chat-dialog-text-align": runtimeTextAlignIsExplicit(dialogText, dialogFallback)
      ? (dialogText.align ?? dialogFallback.align ?? "center")
      : "var(--chat-dialog-text-theme-align, center)",
    "--chat-dialog-text-direction": dialogText.direction ?? dialogFallback.direction ?? "ltr",
    "--chat-dialog-render-direction": "ltr",
    "--chat-name-runtime-color": runtimeTextColor(nameText.color, nameFallback.color, "--chat-name-theme-color"),
    "--chat-name-runtime-font-family": runtimeTextFontFamily(nameText.fontFamily, "--chat-name-theme-font-family"),
    "--chat-name-runtime-font-size": runtimeTextFontSize(
      nameText.fontSize,
      nameFallback.fontSize,
      "--chat-name-theme-font-size",
    ),
    "--chat-name-runtime-font-weight": runtimeTextFontWeight(
      nameText.bold,
      nameFallback.bold,
      "--chat-name-theme-font-weight",
      "800",
      "600",
      runtimeTextBoldIsExplicit(nameText, nameFallback),
    ),
  };
}
