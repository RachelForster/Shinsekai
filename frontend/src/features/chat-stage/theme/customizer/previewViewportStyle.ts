import type { ChatStageStyle } from "../../../../shared/theme/chatChromeTheme";
import type { ChatThemeManifest } from "../../../../shared/theme/chatTheme";

export type PreviewViewportId = "desktop" | "compact" | "mobile";

export interface PreviewViewportSpec {
  height: number;
  id: PreviewViewportId;
  width: number;
}

export const PREVIEW_VIEWPORTS: Readonly<Record<PreviewViewportId, PreviewViewportSpec>> = {
  compact: { height: 640, id: "compact", width: 960 },
  desktop: { height: 720, id: "desktop", width: 1280 },
  mobile: { height: 720, id: "mobile", width: 390 },
};

function formatPx(value: number): string {
  return `${Math.round(value * 100) / 100}px`;
}

export function convertViewportUnits(value: string, width: number, height: number): string {
  return value
    .replace(/env\(\s*safe-area-inset-bottom(?:\s*,[^)]+)?\)/gi, "0px")
    .replace(/(-?\d+(?:\.\d+)?)vw\b/gi, (_, raw) => formatPx((Number.parseFloat(raw) * width) / 100))
    .replace(/(-?\d+(?:\.\d+)?)(?:svh|dvh|lvh|vh)\b/gi, (_, raw) => formatPx((Number.parseFloat(raw) * height) / 100));
}

function clampPx(value: number, min: number, max: number): string {
  return formatPx(Math.min(max, Math.max(min, value)));
}

function virtualStageDefaults(width: number, height: number): ChatStageStyle {
  const mobile = width <= 860;
  const safeX = mobile ? 12 : Math.min(36, Math.max(14, (width * 3) / 100));
  const safeTop = mobile ? 12 : Math.min(24, Math.max(12, (width * 2.2) / 100));
  return {
    "--chat-dialog-max-width": mobile ? formatPx(width - 24) : formatPx(width - 40),
    "--chat-dialog-name-input-gap": formatPx((height * 22) / 100),
    "--chat-dialog-toolbar-available-width": `calc(${formatPx(width - 2 * safeX)} / var(--chat-toolbar-runtime-scale, 1))`,
    "--chat-dialog-toolbar-layer-max-width": mobile ? formatPx(width - 24) : formatPx(width - 40),
    "--chat-dialog-toolbar-reserved-height": clampPx((height * 6.4) / 100, 54, 68),
    "--chat-dialog-width": mobile ? formatPx(width - 24) : `min(${formatPx((width * 86) / 100)}, 1040px)`,
    "--chat-input-button-size": clampPx((height * 5.3) / 100, 42, 52),
    "--chat-input-resolved-width": mobile
      ? `min(var(--chat-input-max-width), ${formatPx(width - 24)})`
      : `min(var(--chat-input-max-width), var(--chat-ui-runtime-width), ${formatPx(width - 32)})`,
    "--chat-name-left": clampPx((width * 3) / 100, 16, 26),
    "--chat-options-name-clearance": clampPx((height * 7.1) / 100, 56, 76),
    "--chat-options-width": clampPx((width * 54) / 100, 300, 680),
    "--stage-safe-top": formatPx(safeTop),
    "--stage-safe-x": formatPx(safeX),
    // The phone layout sizes itself from these instead of the real window (see mobile-chat-stage.css).
    "--stage-vh": formatPx(height),
    "--stage-vw": formatPx(width),
  } as ChatStageStyle;
}

export function adaptStyleForVirtualViewport(style: ChatStageStyle, width: number, height: number): ChatStageStyle {
  const next: ChatStageStyle = virtualStageDefaults(width, height);
  for (const [key, rawValue] of Object.entries(style)) {
    if (typeof rawValue !== "string") {
      continue;
    }
    (next as Record<string, string>)[key] = convertViewportUnits(rawValue, width, height);
  }
  return next;
}

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function safeSvgColor(value: string | undefined, fallback: string): string {
  const candidate = (value ?? "").trim();
  if (/^#[0-9a-f]{3,8}$/i.test(candidate) || /^rgba?\([^;{}]+\)$/i.test(candidate)) {
    return candidate;
  }
  return fallback;
}

export function buildThemePreviewSvg(manifest: ChatThemeManifest, displayName: string): string {
  const tokens = manifest.tokens ?? {};
  const accent = safeSvgColor(tokens.global?.themeColor, "#d4788e");
  const dialogBg = safeSvgColor(tokens.dialog?.background, "rgba(22, 18, 25, 0.86)");
  const dialogBorder = safeSvgColor(tokens.dialog?.borderColor, accent);
  const dialogText = safeSvgColor(tokens.dialog?.color, "#f7f1f0");
  const nameBg = safeSvgColor(tokens.name?.background, accent);
  const nameColor = safeSvgColor(tokens.name?.color, "#ffffff");
  const optionBg = safeSvgColor(tokens.options?.background, "rgba(26, 24, 34, 0.88)");
  const optionBorder = safeSvgColor(tokens.options?.borderColor, accent);
  const inputBg = safeSvgColor(tokens.input?.background, "rgba(18, 16, 24, 0.86)");
  const sendBg = safeSvgColor(tokens.send?.background, accent);
  const isBorderless = tokens.dialog?.chrome === "none";
  const safeTitle = escapeXml(displayName || manifest.id);

  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">',
    "<defs>",
    '<linearGradient id="stageBg" x1="0" y1="0" x2="0" y2="1">',
    '<stop offset="0%" stop-color="#12182b"/>',
    '<stop offset="56%" stop-color="#253252"/>',
    '<stop offset="100%" stop-color="#0b0e18"/>',
    "</linearGradient>",
    `<radialGradient id="accentGlow" cx="72%" cy="28%" r="48%"><stop offset="0%" stop-color="${accent}" stop-opacity="0.42"/><stop offset="100%" stop-color="${accent}" stop-opacity="0"/></radialGradient>`,
    "</defs>",
    '<rect width="640" height="360" fill="url(#stageBg)"/>',
    '<rect width="640" height="360" fill="url(#accentGlow)"/>',
    '<circle cx="510" cy="78" r="32" fill="#fff1d2" opacity="0.86"/>',
    `<rect x="190" y="92" width="260" height="38" rx="12" fill="${optionBg}" stroke="${optionBorder}" stroke-width="1.5"/>`,
    `<rect x="206" y="106" width="128" height="10" rx="5" fill="${dialogText}" opacity="0.85"/>`,
    isBorderless
      ? `<rect x="64" y="182" width="512" height="104" rx="12" fill="rgba(0,0,0,0.28)" stroke="${accent}" stroke-dasharray="6 5" stroke-opacity="0.5"/>`
      : `<rect x="64" y="182" width="512" height="104" rx="14" fill="${dialogBg}" stroke="${dialogBorder}" stroke-width="2"/>`,
    `<rect x="84" y="164" width="142" height="30" rx="8" fill="${nameBg}" stroke="${dialogBorder}" stroke-width="1.2"/>`,
    `<text x="100" y="184" font-family="sans-serif" font-size="13" font-weight="700" fill="${nameColor}">${safeTitle.slice(0, 18)}</text>`,
    `<rect x="92" y="214" width="420" height="12" rx="6" fill="${dialogText}" opacity="0.9"/>`,
    `<rect x="92" y="236" width="320" height="12" rx="6" fill="${dialogText}" opacity="0.68"/>`,
    `<rect x="116" y="302" width="408" height="40" rx="20" fill="${inputBg}" stroke="${dialogBorder}" stroke-opacity="0.45" stroke-width="1.2"/>`,
    `<circle cx="498" cy="322" r="14" fill="${sendBg}"/>`,
    "</svg>",
  ].join("");
}

export function generateThemePreviewSvgFile(manifest: ChatThemeManifest, displayName: string): File {
  const svg = buildThemePreviewSvg(manifest, displayName);
  return new File([svg], "preview.svg", { type: "image/svg+xml" });
}
