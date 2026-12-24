import type { ChatStageStyle } from "../chatChromeTheme";
import type { NineSlice } from "./types";

const forbiddenCssDeclaration =
  /\b(width|height|min-width|max-width|min-height|max-height|position|left|right|top|bottom|font-size)\s*:/i;

export function isSafeCssValue(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return false;
  }
  if (/[{};]/.test(trimmed)) {
    return false;
  }
  if (/url\s*\(/i.test(trimmed)) {
    return false;
  }
  return !forbiddenCssDeclaration.test(trimmed);
}

export function normalizeThemeAssetRef(value: unknown) {
  if (typeof value !== "string") {
    return "";
  }
  const normalized = value.trim().replace(/\\/g, "/");
  if (!normalized) {
    return "";
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(normalized)) {
    return "";
  }
  if (normalized.startsWith("/") || normalized.startsWith("\\")) {
    return "";
  }
  const parts = normalized.split("/");
  if (parts.some((part) => part === "..")) {
    return "";
  }
  return parts.filter(Boolean).join("/");
}

export function resolveThemeAssetUrl(rel: unknown, assetUrl: (rel: string) => string) {
  const normalized = normalizeThemeAssetRef(rel);
  return normalized ? assetUrl(normalized) : "";
}

export function clampNumber(value: unknown, fallback: number, min: number, max: number) {
  const next = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(next)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, next));
}

export function normalizeNineSlice(value: unknown, fallback = 32): NineSlice {
  if (Array.isArray(value)) {
    return value.length === 4
      ? (value.map((item) => clampNumber(item, fallback, 1, 200)) as [number, number, number, number])
      : fallback;
  }
  return clampNumber(value, fallback, 1, 200);
}

export function nineSliceCssValue(slice: NineSlice) {
  return Array.isArray(slice) ? slice.join(" ") : String(slice);
}

export function nineSliceWidthCssValue(slice: NineSlice) {
  return Array.isArray(slice) ? slice.map((value) => `${value}px`).join(" ") : `${slice}px`;
}

export function setStyleVar(style: ChatStageStyle, name: `--${string}`, value: unknown) {
  if (!isSafeCssValue(value)) {
    return;
  }
  style[name] = value.trim();
}

export function setPxVar(
  style: ChatStageStyle,
  name: `--${string}`,
  value: unknown,
  fallback: number,
  min: number,
  max: number,
) {
  if (typeof value !== "number") {
    return;
  }
  style[name] = `${clampNumber(value, fallback, min, max)}px`;
}

export function setFloatVar(
  style: ChatStageStyle,
  name: `--${string}`,
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  precision = 2,
  unit = "",
) {
  if (typeof value !== "number") {
    return;
  }
  const clamped = Number(clampNumber(value, fallback, min, max).toFixed(precision));
  style[name] = `${clamped}${unit}`;
}

export function setVhVar(style: ChatStageStyle, name: `--${string}`, value: unknown, min: number, max: number) {
  if (typeof value !== "number") {
    return;
  }
  style[name] = `${Number(clampNumber(value, min, min, max).toFixed(2))}svh`;
}

export function setVhClampVar(
  style: ChatStageStyle,
  name: `--${string}`,
  value: unknown,
  min: number,
  max: number,
  minPx: number,
  maxPx: number,
) {
  if (typeof value !== "number") {
    return;
  }
  const vh = Number(clampNumber(value, min, min, max).toFixed(2));
  style[name] = `clamp(${minPx}px, ${vh}svh, ${maxPx}px)`;
}

export function setVwClampVar(
  style: ChatStageStyle,
  name: `--${string}`,
  value: unknown,
  min: number,
  max: number,
  minPx: number,
  maxPx: number,
) {
  if (typeof value !== "number") {
    return;
  }
  const vw = Number(clampNumber(value, min, min, max).toFixed(2));
  style[name] = `clamp(${minPx}px, ${vw}vw, ${maxPx}px)`;
}

export function setIntegerVar(
  style: ChatStageStyle,
  name: `--${string}`,
  value: unknown,
  fallback: number,
  min: number,
  max: number,
) {
  if (typeof value !== "number") {
    return;
  }
  style[name] = String(Math.round(clampNumber(value, fallback, min, max)));
}

export function quotedFontFamily(value: string) {
  const trimmed = value.trim();
  if (!trimmed) {
    return "";
  }
  if (!isSafeCssValue(trimmed)) {
    return "";
  }
  if (trimmed.includes(",")) {
    return trimmed;
  }
  if (/["']/.test(trimmed) || /^[a-z0-9_-]+$/i.test(trimmed)) {
    return trimmed;
  }
  return `"${trimmed.split('"').join('\\"')}"`;
}
