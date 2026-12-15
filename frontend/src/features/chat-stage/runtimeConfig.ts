import type { CSSProperties } from "react";

import type { ChatStageSprite } from "./chatState";
import { resolveVnDialogViewportStyle, STAGE_AUTO_SCALE_MAX, type StageViewportState } from "./dialogViewportLayout";
import { DEFAULT_MINI_INPUT_SHORTCUT, normalizeMiniInputShortcut } from "./miniInputShortcut";
import { normalizeVisualFraming, type VisualFraming } from "../../modules/character-visual";
import {
  emitDesktopChatStageRuntimeConfigChange,
  onDesktopChatStageRuntimeConfigChange,
} from "../../shared/desktop/desktopApi";
import { DEFAULT_TYPEWRITER_CPS } from "../../shared/theme/chatTheme";
import { normalizeThemeColor } from "../../shared/theme/appTheme";
import {
  chatStageRuntimeTextStyle,
  chatStageTextAlignments,
  chatStageTextDirections,
  defaultChatStageRuntimeTextConfig,
  sanitizeRuntimeColor,
  type ChatStageTextAlign,
  type ChatStageTextDirection,
  type ChatStageTextStyleConfig,
} from "./runtimeTextStyle";

export {
  chatStageRuntimeTextStyle,
  chatStageTextAlignments,
  chatStageTextDirections,
  effectiveChatStageTextStyle,
  type ChatStageTextAlign,
  type ChatStageTextDirection,
  type ChatStageTextStyleConfig,
  type ChatStageTextStylePatch,
  type ChatStageTextStyleTarget,
} from "./runtimeTextStyle";

export const clickThroughGuardIntervalMs = 32;
export const DEFAULT_CHAT_STAGE_ACCENT = "#d4788e";
const defaultChatDialogRuntimeWidth = "1040px";
const runtimeConfigStorageKey = "shinsekai-chat-stage-runtime-config";
const runtimeConfigChangeEventName = "shinsekai:chat-stage-runtime-config-change";
export const chatStageRuntimeConfigVersion = 4;
export const runtimeTextSpeedMin = 1;
export const runtimeTextSpeedMax = 200;
export const runtimeDialogOpacityMin = 0.35;
export const runtimeDialogOpacityMax = 1;
export const runtimeDialogOpacityStep = 0.05;
export const runtimeDialogFillOpacityMin = 0;
export const runtimeDialogFillOpacityMax = 1;
export const runtimeDialogFillOpacityStep = 0.05;
export const runtimeDialogWidthPctDefault = 86;
export const runtimeDialogWidthPctMin = 40;
export const runtimeDialogWidthPctMax = 100;
export const runtimeDialogWidthPctStep = 1;
export const runtimeDialogScaleMin = 0.8;
export const runtimeDialogScaleMax = 1.2;
export const runtimeDialogScaleStep = 0.05;
export const runtimeSpriteDefaultScaleKey = "__default__";
export const runtimeSpriteScaleMin = 0;
export const runtimeSpriteScaleMax = 3;
export const runtimeSpriteScaleStep = 0.05;
export const runtimeSpriteOffsetMin = -240;
export const runtimeSpriteOffsetMax = 240;
export const runtimeSpriteOffsetStep = 4;
export const runtimeWindowScaleMin = 0.8;
export const runtimeWindowScaleMax = 1.2;
export const runtimeWindowScaleStep = 0.05;
export const runtimeUiAutoScaleMin = 0.5;
export const runtimeChromeScaleMin = 0.76;
export const runtimeChromeScaleMax = 1.08;
export const runtimeNameFontSizeMin = 11;
export const runtimeNameFontSizeMax = 56;
export const runtimeDialogFontSizeMin = 12;
export const runtimeDialogFontSizeMax = 64;
export const chatStageDialogFillGradientModes = ["single", "dual"] as const;
export const chatStageDialogFillGradientDirections = ["to-bottom", "to-top"] as const;

export type ChatStageDialogFillGradientMode = (typeof chatStageDialogFillGradientModes)[number];
export type ChatStageDialogFillGradientDirection = (typeof chatStageDialogFillGradientDirections)[number];

export interface ChatStageDialogFillConfig {
  color: string;
  color2: string;
  gradient: boolean;
  gradientDirection: ChatStageDialogFillGradientDirection;
  gradientMode: ChatStageDialogFillGradientMode;
  opacity: number;
}

export interface ChatStageRuntimeConfig {
  alwaysOnTop: boolean;
  auto: boolean;
  autoHideInput: boolean;
  autoHideTopTools: boolean;
  bgmVolume: number;
  effectVolume: number;
  configThemeColor: string;
  configUseMainThemeColor: boolean;
  dialogFill: ChatStageDialogFillConfig;
  dialogOpacity: number;
  dialogScale: number;
  dialogWidthPct: number | null;
  immersiveMode: boolean;
  longPressTalk: boolean;
  miniAvatarMode: boolean;
  miniInputShortcut: string;
  spriteScales: Record<string, number>;
  spriteFramings: Record<string, VisualFraming>;
  spriteOffsetX: number;
  spriteOffsetY: number;
  typewriterCps: number | null;
  windowScale: number;
  nameText: ChatStageTextStyleConfig;
  dialogText: ChatStageTextStyleConfig;
}

export type ChatStageDialogFillPatch = Partial<ChatStageDialogFillConfig>;

interface ChatStageRuntimeConfigStorageEnvelope {
  config: Partial<ChatStageRuntimeConfig>;
  version: number;
}

export const defaultChatStageRuntimeConfig: ChatStageRuntimeConfig = {
  alwaysOnTop: true,
  auto: false,
  autoHideInput: true,
  autoHideTopTools: true,
  bgmVolume: 1,
  effectVolume: 1,
  configThemeColor: DEFAULT_CHAT_STAGE_ACCENT,
  configUseMainThemeColor: true,
  dialogText: { ...defaultChatStageRuntimeTextConfig.dialogText },
  dialogFill: {
    color: "#16120f",
    color2: "#16120f",
    gradient: false,
    gradientDirection: "to-bottom",
    gradientMode: "single",
    opacity: 0.86,
  },
  dialogOpacity: 1,
  dialogScale: 1,
  dialogWidthPct: null,
  immersiveMode: false,
  longPressTalk: false,
  miniAvatarMode: false,
  miniInputShortcut: DEFAULT_MINI_INPUT_SHORTCUT,
  nameText: { ...defaultChatStageRuntimeTextConfig.nameText },
  spriteScales: {},
  spriteFramings: {},
  spriteOffsetX: 0,
  spriteOffsetY: 0,
  typewriterCps: null,
  windowScale: 1,
};

export function clampRuntimeNumber(value: unknown, fallback: number, min: number, max: number) {
  const next = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(next)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, next));
}

function normalizeRuntimeDialogWidthPct(value: unknown): number | null {
  if (
    value == null ||
    (typeof value !== "number" && typeof value !== "string") ||
    (typeof value === "string" && !value.trim())
  ) {
    return null;
  }
  const next = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(next)) {
    return null;
  }
  return Math.round(Math.min(runtimeDialogWidthPctMax, Math.max(runtimeDialogWidthPctMin, next)));
}

function readRuntimeSpriteScales(
  parsed: Partial<ChatStageRuntimeConfig> & { spriteScale?: unknown },
  storedVersion: number,
) {
  const spriteScales: Record<string, number> = {};
  const rawSpriteScales = parsed.spriteScales;
  if (rawSpriteScales && typeof rawSpriteScales === "object" && !Array.isArray(rawSpriteScales)) {
    for (const [key, value] of Object.entries(rawSpriteScales)) {
      const trimmedKey = key.trim();
      if (!trimmedKey) {
        continue;
      }
      spriteScales[trimmedKey] = clampRuntimeNumber(value, 1, runtimeSpriteScaleMin, runtimeSpriteScaleMax);
    }
  }
  if (!Object.keys(spriteScales).length && parsed.spriteScale != null) {
    spriteScales[runtimeSpriteDefaultScaleKey] = clampRuntimeNumber(
      parsed.spriteScale,
      1,
      runtimeSpriteScaleMin,
      runtimeSpriteScaleMax,
    );
  }
  if (storedVersion < chatStageRuntimeConfigVersion) {
    const legacyKeys = Object.keys(spriteScales).sort((left, right) => {
      const leftIndex = Number(/-(\d+)$/.exec(left)?.[1] ?? Number.MAX_SAFE_INTEGER);
      const rightIndex = Number(/-(\d+)$/.exec(right)?.[1] ?? Number.MAX_SAFE_INTEGER);
      return leftIndex - rightIndex;
    });
    for (const legacyKey of legacyKeys) {
      const match = /^(.+)-(\d+)$/.exec(legacyKey);
      const characterKey = match?.[1]?.trim();
      const scale = spriteScales[legacyKey];
      if (characterKey && scale != null && spriteScales[characterKey] == null) {
        spriteScales[characterKey] = scale;
      }
    }
  }
  return spriteScales;
}

function sanitizeRuntimeFontFamily(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, 120) : "";
}

function sanitizeRuntimeTextAlign(value: unknown, fallback: ChatStageTextAlign): ChatStageTextAlign {
  return typeof value === "string" && chatStageTextAlignments.includes(value as ChatStageTextAlign)
    ? (value as ChatStageTextAlign)
    : fallback;
}

function sanitizeRuntimeTextDirection(value: unknown, fallback: ChatStageTextDirection): ChatStageTextDirection {
  return typeof value === "string" && chatStageTextDirections.includes(value as ChatStageTextDirection)
    ? (value as ChatStageTextDirection)
    : fallback;
}

function sanitizeRuntimeDialogFillGradientMode(
  value: unknown,
  fallback: ChatStageDialogFillGradientMode,
): ChatStageDialogFillGradientMode {
  return typeof value === "string" &&
    chatStageDialogFillGradientModes.includes(value as ChatStageDialogFillGradientMode)
    ? (value as ChatStageDialogFillGradientMode)
    : fallback;
}

function sanitizeRuntimeDialogFillGradientDirection(
  value: unknown,
  fallback: ChatStageDialogFillGradientDirection,
): ChatStageDialogFillGradientDirection {
  return typeof value === "string" &&
    chatStageDialogFillGradientDirections.includes(value as ChatStageDialogFillGradientDirection)
    ? (value as ChatStageDialogFillGradientDirection)
    : fallback;
}

function readRuntimeDialogFill(parsed: Partial<ChatStageDialogFillConfig> | undefined): ChatStageDialogFillConfig {
  const fallback = defaultChatStageRuntimeConfig.dialogFill;
  return {
    color: sanitizeRuntimeColor(parsed?.color, fallback.color),
    color2: sanitizeRuntimeColor(parsed?.color2, fallback.color2),
    gradient: typeof parsed?.gradient === "boolean" ? parsed.gradient : fallback.gradient,
    gradientDirection: sanitizeRuntimeDialogFillGradientDirection(
      parsed?.gradientDirection,
      fallback.gradientDirection,
    ),
    gradientMode: sanitizeRuntimeDialogFillGradientMode(parsed?.gradientMode, fallback.gradientMode),
    opacity: clampRuntimeNumber(
      parsed?.opacity,
      fallback.opacity,
      runtimeDialogFillOpacityMin,
      runtimeDialogFillOpacityMax,
    ),
  };
}

function readRuntimeTextStyle(
  parsed: Partial<ChatStageTextStyleConfig> | undefined,
  fallback: ChatStageTextStyleConfig,
  min: number,
  max: number,
) {
  const next: ChatStageTextStyleConfig = {
    alignOverride: typeof parsed?.alignOverride === "boolean" ? parsed.alignOverride : undefined,
    bold: typeof parsed?.bold === "boolean" ? parsed.bold : fallback.bold,
    boldOverride: typeof parsed?.boldOverride === "boolean" ? parsed.boldOverride : undefined,
    color: sanitizeRuntimeColor(parsed?.color, fallback.color),
    fontFamily: sanitizeRuntimeFontFamily(parsed?.fontFamily) || fallback.fontFamily,
    fontSize: Math.round(clampRuntimeNumber(parsed?.fontSize, fallback.fontSize, min, max)),
  };
  if (fallback.align) {
    next.align = sanitizeRuntimeTextAlign(parsed?.align, fallback.align);
  }
  if (fallback.direction) {
    next.direction = sanitizeRuntimeTextDirection(parsed?.direction, fallback.direction);
  }
  return next;
}

function isRuntimeRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function unwrapRuntimeConfigStoragePayload(value: unknown): {
  config: Partial<ChatStageRuntimeConfig>;
  version: number;
} {
  if (!isRuntimeRecord(value)) {
    return { config: {}, version: 0 };
  }
  if (typeof value.version === "number" && isRuntimeRecord(value.config)) {
    return {
      config: value.config as Partial<ChatStageRuntimeConfig>,
      version: value.version,
    };
  }
  return { config: value as Partial<ChatStageRuntimeConfig>, version: 0 };
}

export function normalizeChatStageRuntimeConfig(value: unknown): ChatStageRuntimeConfig {
  const { config: parsed, version } = unwrapRuntimeConfigStoragePayload(value);
  return {
    alwaysOnTop:
      typeof parsed.alwaysOnTop === "boolean" ? parsed.alwaysOnTop : defaultChatStageRuntimeConfig.alwaysOnTop,
    auto: typeof parsed.auto === "boolean" ? parsed.auto : defaultChatStageRuntimeConfig.auto,
    autoHideInput:
      typeof parsed.autoHideInput === "boolean" ? parsed.autoHideInput : defaultChatStageRuntimeConfig.autoHideInput,
    autoHideTopTools:
      typeof parsed.autoHideTopTools === "boolean"
        ? parsed.autoHideTopTools
        : defaultChatStageRuntimeConfig.autoHideTopTools,
    bgmVolume:
      typeof parsed.bgmVolume === "number" && Number.isFinite(parsed.bgmVolume)
        ? Math.min(1, Math.max(0, parsed.bgmVolume))
        : defaultChatStageRuntimeConfig.bgmVolume,
    effectVolume:
      typeof parsed.effectVolume === "number" && Number.isFinite(parsed.effectVolume)
        ? Math.min(1, Math.max(0, parsed.effectVolume))
        : defaultChatStageRuntimeConfig.effectVolume,
    configThemeColor: sanitizeRuntimeColor(parsed.configThemeColor, defaultChatStageRuntimeConfig.configThemeColor),
    configUseMainThemeColor:
      typeof parsed.configUseMainThemeColor === "boolean"
        ? parsed.configUseMainThemeColor
        : defaultChatStageRuntimeConfig.configUseMainThemeColor,
    dialogFill: readRuntimeDialogFill(parsed.dialogFill),
    dialogOpacity: clampRuntimeNumber(
      parsed.dialogOpacity,
      defaultChatStageRuntimeConfig.dialogOpacity,
      runtimeDialogOpacityMin,
      runtimeDialogOpacityMax,
    ),
    dialogScale: clampRuntimeNumber(
      parsed.dialogScale,
      defaultChatStageRuntimeConfig.dialogScale,
      runtimeDialogScaleMin,
      runtimeDialogScaleMax,
    ),
    dialogWidthPct: normalizeRuntimeDialogWidthPct(parsed.dialogWidthPct),
    immersiveMode:
      typeof parsed.immersiveMode === "boolean" ? parsed.immersiveMode : defaultChatStageRuntimeConfig.immersiveMode,
    longPressTalk:
      typeof parsed.longPressTalk === "boolean" ? parsed.longPressTalk : defaultChatStageRuntimeConfig.longPressTalk,
    miniAvatarMode:
      typeof parsed.miniAvatarMode === "boolean" ? parsed.miniAvatarMode : defaultChatStageRuntimeConfig.miniAvatarMode,
    miniInputShortcut:
      typeof parsed.miniInputShortcut === "string"
        ? normalizeMiniInputShortcut(parsed.miniInputShortcut, defaultChatStageRuntimeConfig.miniInputShortcut)
        : defaultChatStageRuntimeConfig.miniInputShortcut,
    typewriterCps:
      parsed.typewriterCps == null
        ? null
        : Math.round(
            clampRuntimeNumber(parsed.typewriterCps, DEFAULT_TYPEWRITER_CPS, runtimeTextSpeedMin, runtimeTextSpeedMax),
          ),
    spriteScales: readRuntimeSpriteScales(parsed, version),
    spriteFramings: readRuntimeSpriteFramings(parsed.spriteFramings),
    spriteOffsetX: Math.round(
      clampRuntimeNumber(
        parsed.spriteOffsetX,
        defaultChatStageRuntimeConfig.spriteOffsetX,
        runtimeSpriteOffsetMin,
        runtimeSpriteOffsetMax,
      ),
    ),
    spriteOffsetY: Math.round(
      clampRuntimeNumber(
        parsed.spriteOffsetY,
        defaultChatStageRuntimeConfig.spriteOffsetY,
        runtimeSpriteOffsetMin,
        runtimeSpriteOffsetMax,
      ),
    ),
    windowScale: clampRuntimeNumber(
      parsed.windowScale,
      defaultChatStageRuntimeConfig.windowScale,
      runtimeWindowScaleMin,
      runtimeWindowScaleMax,
    ),
    nameText: readRuntimeTextStyle(
      parsed.nameText,
      defaultChatStageRuntimeConfig.nameText,
      runtimeNameFontSizeMin,
      runtimeNameFontSizeMax,
    ),
    dialogText: readRuntimeTextStyle(
      parsed.dialogText,
      defaultChatStageRuntimeConfig.dialogText,
      runtimeDialogFontSizeMin,
      runtimeDialogFontSizeMax,
    ),
  };
}

function persistedRuntimeConfigEnvelope(config: ChatStageRuntimeConfig): ChatStageRuntimeConfigStorageEnvelope {
  return {
    config,
    version: chatStageRuntimeConfigVersion,
  };
}

export function readChatStageRuntimeConfig(): ChatStageRuntimeConfig {
  if (typeof window === "undefined") {
    return defaultChatStageRuntimeConfig;
  }
  try {
    const raw = window.localStorage.getItem(runtimeConfigStorageKey);
    if (!raw) {
      return defaultChatStageRuntimeConfig;
    }
    return normalizeChatStageRuntimeConfig(JSON.parse(raw));
  } catch {
    return defaultChatStageRuntimeConfig;
  }
}

export function writeChatStageRuntimeConfig(config: ChatStageRuntimeConfig) {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(runtimeConfigStorageKey, JSON.stringify(persistedRuntimeConfigEnvelope(config)));
  } catch {
    // localStorage may be unavailable in hardened webviews.
  }
}

export function resetChatStageRuntimeThemeAppearance(
  config: ChatStageRuntimeConfig,
  themeColor?: string | null,
): ChatStageRuntimeConfig {
  return {
    ...config,
    configThemeColor: normalizeThemeColor(themeColor),
    configUseMainThemeColor: false,
    dialogFill: { ...defaultChatStageRuntimeConfig.dialogFill },
    dialogText: {
      ...defaultChatStageRuntimeConfig.dialogText,
      direction: config.dialogText.direction ?? defaultChatStageRuntimeConfig.dialogText.direction,
    },
    nameText: { ...defaultChatStageRuntimeConfig.nameText },
  };
}

export function resetPersistedChatStageRuntimeThemeAppearance(themeColor?: string | null) {
  const next = resetChatStageRuntimeThemeAppearance(readChatStageRuntimeConfig(), themeColor);
  writeChatStageRuntimeConfig(next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(runtimeConfigChangeEventName, { detail: next }));
  }
  void emitDesktopChatStageRuntimeConfigChange(next).catch((error: unknown) => {
    console.error("Desktop chat runtime config broadcast failed", error);
  });
  return next;
}

export function subscribeChatStageRuntimeConfig(listener: (config: ChatStageRuntimeConfig) => void) {
  if (typeof window === "undefined") {
    return () => undefined;
  }
  const handleWindowChange = (event: Event) => {
    listener(normalizeChatStageRuntimeConfig((event as CustomEvent<unknown>).detail));
  };
  const handleStorageChange = (event: StorageEvent) => {
    if (event.key !== runtimeConfigStorageKey) {
      return;
    }
    if (!event.newValue) {
      listener(defaultChatStageRuntimeConfig);
      return;
    }
    try {
      listener(normalizeChatStageRuntimeConfig(JSON.parse(event.newValue)));
    } catch {
      listener(readChatStageRuntimeConfig());
    }
  };
  let disposed = false;
  let unlistenDesktop: (() => void) | undefined;

  window.addEventListener(runtimeConfigChangeEventName, handleWindowChange);
  window.addEventListener("storage", handleStorageChange);
  void onDesktopChatStageRuntimeConfigChange((config) => {
    if (!disposed) {
      listener(normalizeChatStageRuntimeConfig(config));
    }
  })
    .then((unlisten) => {
      if (disposed) {
        unlisten();
      } else {
        unlistenDesktop = unlisten;
        listener(readChatStageRuntimeConfig());
      }
    })
    .catch((error: unknown) => {
      console.error("Desktop chat runtime config listener failed", error);
    });

  return () => {
    disposed = true;
    window.removeEventListener(runtimeConfigChangeEventName, handleWindowChange);
    window.removeEventListener("storage", handleStorageChange);
    unlistenDesktop?.();
  };
}

export function runtimeSpriteKey(sprite: ChatStageSprite, index: number) {
  // Key sprite scale by CHARACTER identity (same order as chatStageSpriteCharacterName),
  // never the volatile `id`: the backend sends `id` as "{name}-0" in snapshots but the
  // live `sprite.show` event uses "{name}", so an id-first key gives one character's
  // sprites mismatched sizes as expressions swap or the stage reloads.
  return (sprite.characterName ?? sprite.label ?? sprite.id ?? "").trim() || `slot-${sprite.slot ?? index}`;
}

export function runtimeSpriteLabel(sprite: ChatStageSprite, index: number) {
  return sprite.label || sprite.characterName || sprite.id || `#${index + 1}`;
}

export function runtimeSpriteScale(config: ChatStageRuntimeConfig, sprite: ChatStageSprite, index: number) {
  const key = runtimeSpriteKey(sprite, index);
  return config.spriteScales[key] ?? config.spriteScales[runtimeSpriteDefaultScaleKey] ?? 1;
}

function readRuntimeSpriteFramings(value: unknown): Record<string, VisualFraming> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, framing]) => key.trim() && framing && typeof framing === "object" && !Array.isArray(framing))
      .map(([key, framing]) => [key.trim(), normalizeVisualFraming(framing)]),
  );
}

export function runtimeSpriteFramingKey(sprite: ChatStageSprite, index: number) {
  const identity = sprite.identityKey?.trim();
  if (identity) return identity;
  // Older producers cannot distinguish character names from image filename labels.
  // Keep their assets separate rather than persisting an ambiguous display name.
  const asset = sprite.modelUrl || sprite.path;
  return asset ? `asset:${asset}` : `sprite:${sprite.id || `slot-${sprite.slot ?? index}`}`;
}

export function runtimeSpriteFraming(config: ChatStageRuntimeConfig, sprite: ChatStageSprite, index: number) {
  return normalizeVisualFraming(config.spriteFramings[runtimeSpriteFramingKey(sprite, index)]);
}

function hexToRgb(value: string) {
  const match = value.match(/^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i);
  if (!match) {
    return null;
  }
  return {
    b: Number.parseInt(match[3] ?? "0", 16),
    g: Number.parseInt(match[2] ?? "0", 16),
    r: Number.parseInt(match[1] ?? "0", 16),
  };
}

function runtimeRgba(color: string, opacity: number) {
  const rgb = hexToRgb(color);
  const alpha = Number(clampRuntimeNumber(opacity, 1, 0, 1).toFixed(3));
  return rgb ? `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})` : color;
}

function dialogFillMatchesDefault(fill: ChatStageDialogFillConfig) {
  const fallback = defaultChatStageRuntimeConfig.dialogFill;
  return (
    fill.color === fallback.color &&
    fill.color2 === fallback.color2 &&
    fill.gradient === fallback.gradient &&
    fill.gradientDirection === fallback.gradientDirection &&
    fill.gradientMode === fallback.gradientMode &&
    fill.opacity === fallback.opacity
  );
}

function runtimeDialogFillBackground(fill: ChatStageDialogFillConfig) {
  if (dialogFillMatchesDefault(fill)) {
    return undefined;
  }
  const primary = runtimeRgba(fill.color, fill.opacity);
  if (!fill.gradient) {
    return primary;
  }
  if (fill.gradientMode === "dual") {
    return `linear-gradient(180deg, ${primary}, ${runtimeRgba(fill.color2, fill.opacity)})`;
  }
  const angle = fill.gradientDirection === "to-top" ? "0deg" : "180deg";
  const transparent = runtimeRgba(fill.color, 0);
  return `linear-gradient(${angle}, ${primary}, ${transparent})`;
}

export function chatStageRuntimeStyle(
  config: ChatStageRuntimeConfig,
  themeStyle: CSSProperties,
  fallbackAccent = DEFAULT_CHAT_STAGE_ACCENT,
  viewport?: StageViewportState | null,
  autoScale = 1,
): CSSProperties {
  // Follow the active chat theme's own colour (--chat-theme-color) with an independent stage
  // default fallback, never the main app's --theme-accent; a colour picked by hand still wins.
  const chatThemeColor = (themeStyle as Record<string, unknown>)["--chat-theme-color"];
  const followedColor = typeof chatThemeColor === "string" && chatThemeColor.trim() ? chatThemeColor : fallbackAccent;
  const configAccent = normalizeThemeColor(config.configUseMainThemeColor ? followedColor : config.configThemeColor);
  const dialogFillBackground = runtimeDialogFillBackground(config.dialogFill);
  const dialogScale = clampRuntimeNumber(
    config.dialogScale,
    defaultChatStageRuntimeConfig.dialogScale,
    runtimeDialogScaleMin,
    runtimeDialogScaleMax,
  );
  const windowScale = clampRuntimeNumber(
    config.windowScale,
    defaultChatStageRuntimeConfig.windowScale,
    runtimeWindowScaleMin,
    runtimeWindowScaleMax,
  );
  // One UI scale for the whole stage: the user's window scale times the window-size auto scale.
  const windowAutoScale = clampRuntimeNumber(autoScale, 1, runtimeUiAutoScaleMin, STAGE_AUTO_SCALE_MAX);
  const uiScale = Number((windowScale * windowAutoScale).toFixed(4));
  // Small chrome (top tools, status pills, panels) follows it within a narrower band.
  const chromeScale = Math.min(
    Math.max(runtimeChromeScaleMax, windowAutoScale),
    Math.max(runtimeChromeScaleMin, uiScale),
  );
  const dialogComposedScale = Number((dialogScale * uiScale).toFixed(4));
  const dialogWidthPct = normalizeRuntimeDialogWidthPct(config.dialogWidthPct);
  const dialogLayoutWidth =
    dialogWidthPct == null
      ? null
      : dialogComposedScale === 1
        ? `${dialogWidthPct}vw`
        : `calc(${dialogWidthPct}vw * ${Number((1 / dialogComposedScale).toFixed(8))})`;
  const dialogWidthStyle: Record<string, string> =
    dialogLayoutWidth == null
      ? { "--chat-dialog-runtime-width": defaultChatDialogRuntimeWidth }
      : {
          "--chat-dialog-width": dialogLayoutWidth,
          "--chat-dialog-runtime-width": dialogLayoutWidth,
          "--chat-dialog-max-width": dialogLayoutWidth,
          "--chat-dialog-responsive-width": dialogLayoutWidth,
        };
  const vnViewportStyle = resolveVnDialogViewportStyle({
    config,
    defaultConfig: defaultChatStageRuntimeConfig,
    dialogComposedScale,
    themeStyle,
    uiGrowth: windowAutoScale,
    viewport,
  });
  return {
    ...themeStyle,
    "--chat-config-accent": configAccent,
    "--chat-dialog-runtime-opacity": String(config.dialogOpacity),
    ...(dialogFillBackground ? { "--chat-dialog-runtime-background": dialogFillBackground } : {}),
    "--chat-dialog-runtime-inverse-scale": String(Number((1 / dialogScale).toFixed(4))),
    "--chat-dialog-runtime-scale": String(dialogScale),
    "--chat-dialog-composed-scale": String(dialogComposedScale),
    ...dialogWidthStyle,
    ...chatStageRuntimeTextStyle(config),
    "--chat-sprite-runtime-offset-x": `${config.spriteOffsetX}px`,
    "--chat-sprite-runtime-offset-y": `${config.spriteOffsetY}px`,
    "--chat-toolbar-runtime-scale": String(uiScale),
    "--chat-ui-runtime-width": "1120px",
    "--chat-ui-chrome-scale": String(chromeScale),
    "--chat-ui-window-scale": String(uiScale),
    ...vnViewportStyle,
  } as CSSProperties;
}
