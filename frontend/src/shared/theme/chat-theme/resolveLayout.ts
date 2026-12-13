import { clampNumber } from "./sanitize";
import type {
  ChatStageStyle,
  ChatThemeAnchor,
  ChatThemeElementBlock,
  ChatThemeTierKey,
  ChatThemeTokens,
  ElementLayout,
  ElementMotion,
} from "./types";

/** The blocks that stand for one element on the stage, with the prefix of their CSS variables. */
export const CHAT_THEME_ELEMENT_BLOCKS: readonly (readonly [ChatThemeElementBlock, string])[] = [
  ["dialog", "dialog"],
  ["name", "name"],
  ["options", "options"],
  ["input", "input"],
  ["toolbar", "toolbar"],
  ["topTools", "top-tools"],
  ["status", "status"],
];

export const CHAT_THEME_TIER_KEYS: readonly ChatThemeTierKey[] = ["roomy", "standard", "compact", "tiny", "phone"];

export const CHAT_THEME_ANCHORS: readonly ChatThemeAnchor[] = [
  "top-left",
  "top",
  "top-right",
  "left",
  "center",
  "right",
  "bottom-left",
  "bottom",
  "bottom-right",
];

export const LAYOUT_OFFSET_BOUNDS = [-600, 600] as const;
export const MOTION_DURATION_BOUNDS = [0, 800] as const;
export const MOTION_DISTANCE_BOUNDS = [0, 64] as const;

/** The edge an anchored element belongs to, which is the edge it enters from. */
function anchorEdge(anchor: ChatThemeAnchor): "top" | "bottom" | "left" | "right" | null {
  if (anchor.startsWith("top")) {
    return "top";
  }
  if (anchor.startsWith("bottom")) {
    return "bottom";
  }
  return anchor === "left" || anchor === "right" ? anchor : null;
}

function resolveLayout(style: ChatStageStyle, prefix: string, layout: ElementLayout | undefined) {
  if (!layout || typeof layout !== "object") {
    return;
  }
  const [min, max] = LAYOUT_OFFSET_BOUNDS;
  if (typeof layout.offsetX === "number") {
    style[`--chat-${prefix}-layout-x`] = `${clampNumber(layout.offsetX, 0, min, max)}px`;
  }
  if (typeof layout.offsetY === "number") {
    style[`--chat-${prefix}-layout-y`] = `${clampNumber(layout.offsetY, 0, min, max)}px`;
  }
  if (typeof layout.anchor === "string" && CHAT_THEME_ANCHORS.includes(layout.anchor)) {
    style[`--chat-${prefix}-anchor`] = layout.anchor;
    const edge = anchorEdge(layout.anchor);
    if (edge) {
      style[`--chat-${prefix}-entry-edge`] = edge;
    }
  }
}

function resolveMotion(style: ChatStageStyle, prefix: string, motion: ElementMotion | undefined) {
  if (!motion || typeof motion !== "object") {
    return;
  }
  if (typeof motion.durationMs === "number") {
    const [min, max] = MOTION_DURATION_BOUNDS;
    style[`--chat-${prefix}-entry-duration`] = `${clampNumber(motion.durationMs, 220, min, max)}ms`;
  }
  if (typeof motion.distancePx === "number") {
    const [min, max] = MOTION_DISTANCE_BOUNDS;
    style[`--chat-${prefix}-entry-distance`] = `${clampNumber(motion.distancePx, 10, min, max)}px`;
  }
  if (motion.enter === "fade") {
    style[`--chat-${prefix}-entry-distance`] = "0px";
  } else if (motion.enter === "none") {
    style[`--chat-${prefix}-entry-distance`] = "0px";
    style[`--chat-${prefix}-entry-duration`] = "0.01ms";
  }
}

/** Where each element sits (anchor and offset) and how it arrives, as --chat-<element>-* variables. */
export function resolveLayoutAndMotionTokens(style: ChatStageStyle, tokens: ChatThemeTokens) {
  for (const [block, prefix] of CHAT_THEME_ELEMENT_BLOCKS) {
    const value = tokens[block];
    if (!value || typeof value !== "object") {
      continue;
    }
    resolveLayout(style, prefix, value.dock);
    resolveMotion(style, prefix, value.motion);
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A tier's blocks laid over the theme's own: each block's fields replace the base field by field. */
export function mergeTierTokens(tokens: ChatThemeTokens, tier: ChatThemeTierKey): ChatThemeTokens | null {
  const overrides = tokens.tiers?.[tier];
  if (!isPlainObject(overrides) || Object.keys(overrides).length === 0) {
    return null;
  }
  const merged: Record<string, unknown> = { ...tokens };
  delete merged.tiers;
  for (const [block, value] of Object.entries(overrides)) {
    if (!isPlainObject(value)) {
      continue;
    }
    const base = (tokens as Record<string, unknown>)[block];
    const next: Record<string, unknown> = { ...(isPlainObject(base) ? base : {}) };
    for (const [field, fieldValue] of Object.entries(value)) {
      const baseField = next[field];
      // dock and motion merge one level deeper, so a tier can move an element without restating the rest.
      next[field] =
        (field === "dock" || field === "motion") && isPlainObject(baseField) && isPlainObject(fieldValue)
          ? { ...baseField, ...fieldValue }
          : fieldValue;
    }
    merged[block] = next;
  }
  return merged as ChatThemeTokens;
}

/** What a tier's style changes against the base style; a variable the tier drops is reset to `initial`. */
export function styleOverlay(base: ChatStageStyle, tier: ChatStageStyle): ChatStageStyle {
  const overlay: Record<string, unknown> = {};
  const baseRecord = base as Record<string, unknown>;
  const tierRecord = tier as Record<string, unknown>;
  for (const [key, value] of Object.entries(tierRecord)) {
    if (baseRecord[key] !== value) {
      overlay[key] = value;
    }
  }
  for (const key of Object.keys(baseRecord)) {
    if (!(key in tierRecord)) {
      overlay[key] = "initial";
    }
  }
  return overlay as ChatStageStyle;
}
