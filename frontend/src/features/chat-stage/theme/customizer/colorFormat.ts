export interface ColorAlphaValue {
  alpha: number;
  hex: string;
  valid: boolean;
}

export interface SurfaceBackgroundValue {
  angle: number;
  end: string;
  mode: "solid" | "gradient" | "custom";
  raw: string;
  solid: string;
  start: string;
}

export interface StylePresetOption {
  id: string;
  value: string;
}

export const FONT_PRESETS: readonly StylePresetOption[] = [
  { id: "cjkSans", value: '"Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", sans-serif' },
  { id: "serif", value: 'Georgia, "Noto Serif SC", "Songti SC", serif' },
  { id: "mono", value: '"Cascadia Mono", Consolas, "Courier New", monospace' },
  { id: "system", value: "system-ui, -apple-system, sans-serif" },
];

export const BORDER_RADIUS_PRESETS: readonly string[] = ["0px", "6px", "10px", "16px", "999px"];

export const BOX_SHADOW_PRESETS: readonly StylePresetOption[] = [
  { id: "none", value: "none" },
  { id: "soft", value: "0 14px 34px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.1)" },
  { id: "deep", value: "0 20px 48px -10px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.08)" },
  { id: "glow", value: "0 0 24px rgba(0, 245, 255, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.16)" },
];

export const TEXT_SHADOW_PRESETS: readonly StylePresetOption[] = [
  { id: "none", value: "none" },
  { id: "soft", value: "0 1px 3px rgba(0, 0, 0, 0.55)" },
  { id: "crisp", value: "0 1px 2px rgba(0, 0, 0, 0.85), 0 0 10px rgba(0, 0, 0, 0.4)" },
  { id: "glow", value: "0 0 12px rgba(255, 255, 255, 0.45), 0 1px 4px rgba(0, 0, 0, 0.65)" },
];

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 1;
  }
  return Math.min(1, Math.max(0, value));
}

function byteHex(channel: number): string {
  const clamped = Math.max(0, Math.min(255, Math.round(channel)));
  return clamped.toString(16).padStart(2, "0");
}

function parseChannel(token: string): number | null {
  const trimmed = token.trim();
  if (trimmed.endsWith("%")) {
    const pct = Number.parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(pct) ? (pct / 100) * 255 : null;
  }
  const num = Number.parseFloat(trimmed);
  return Number.isFinite(num) ? num : null;
}

function parseAlphaToken(token: string): number | null {
  const trimmed = token.trim();
  if (trimmed.endsWith("%")) {
    const pct = Number.parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(pct) ? clamp01(pct / 100) : null;
  }
  const num = Number.parseFloat(trimmed);
  return Number.isFinite(num) ? clamp01(num) : null;
}

export function parseColorAlpha(value: string, fallbackHex = "#181d29"): ColorAlphaValue {
  const raw = value.trim();
  if (!raw) {
    return { alpha: 1, hex: fallbackHex, valid: false };
  }
  if (raw.toLowerCase() === "transparent") {
    return { alpha: 0, hex: "#000000", valid: true };
  }
  if (/^#[0-9a-f]{3}$/i.test(raw)) {
    const [, r, g, b] = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(raw) ?? [];
    return { alpha: 1, hex: `#${r}${r}${g}${g}${b}${b}`.toLowerCase(), valid: true };
  }
  if (/^#[0-9a-f]{6}$/i.test(raw)) {
    return { alpha: 1, hex: raw.toLowerCase(), valid: true };
  }
  if (/^#[0-9a-f]{8}$/i.test(raw)) {
    const hex = `#${raw.slice(1, 7).toLowerCase()}`;
    const alpha = Math.round((Number.parseInt(raw.slice(7, 9), 16) / 255) * 100) / 100;
    return { alpha: clamp01(alpha), hex, valid: true };
  }
  const rgbMatch = /^rgba?\(\s*([^)]+)\s*\)$/i.exec(raw);
  if (rgbMatch) {
    const body = rgbMatch[1].trim();
    const slashSplit = body.split("/");
    let rgbParts: string[];
    let alphaPart: string | undefined;
    if (slashSplit.length === 2) {
      rgbParts = slashSplit[0].trim().split(/[\s,]+/);
      alphaPart = slashSplit[1].trim();
    } else {
      const commaParts = body.split(",").map((item) => item.trim());
      if (commaParts.length === 3 || commaParts.length === 4) {
        rgbParts = commaParts.slice(0, 3);
        alphaPart = commaParts[3];
      } else {
        rgbParts = body.split(/\s+/);
      }
    }
    if (rgbParts.length === 3) {
      const r = parseChannel(rgbParts[0]);
      const g = parseChannel(rgbParts[1]);
      const b = parseChannel(rgbParts[2]);
      const a = alphaPart === undefined ? 1 : parseAlphaToken(alphaPart);
      if (r !== null && g !== null && b !== null && a !== null) {
        return {
          alpha: Math.round(a * 100) / 100,
          hex: `#${byteHex(r)}${byteHex(g)}${byteHex(b)}`,
          valid: true,
        };
      }
    }
  }
  return { alpha: 1, hex: fallbackHex, valid: false };
}

export interface HsvColor {
  h: number;
  s: number;
  v: number;
}

export const COLOR_QUICK_SWATCHES: readonly string[] = [
  "#f472b6",
  "#d4788e",
  "#fb7185",
  "#f3cf57",
  "#f59e0b",
  "#34d399",
  "#00f5ff",
  "#8eb9e8",
  "#62c3ff",
  "#8b5cf6",
  "#ff2da3",
  "#f7f1f0",
  "#94a3b8",
  "#1f2430",
  "#161b2e",
  "#0f172a",
];

export function hexToHsv(hex: string): HsvColor {
  const clean = /^#[0-9a-f]{6}$/i.test(hex.trim()) ? hex.trim() : "#181d29";
  const r = Number.parseInt(clean.slice(1, 3), 16) / 255;
  const g = Number.parseInt(clean.slice(3, 5), 16) / 255;
  const b = Number.parseInt(clean.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let h = 0;
  if (delta > 0) {
    if (max === r) {
      h = 60 * (((g - b) / delta) % 6);
    } else if (max === g) {
      h = 60 * ((b - r) / delta + 2);
    } else {
      h = 60 * ((r - g) / delta + 4);
    }
  }
  if (h < 0) {
    h += 360;
  }
  const s = max === 0 ? 0 : delta / max;
  return { h: ((h % 360) + 360) % 360, s, v: max };
}

export function hsvToHex(h: number, s: number, v: number): string {
  const hue = (((Number.isFinite(h) ? h : 0) % 360) + 360) % 360;
  const sat = clamp01(s);
  const val = clamp01(v);
  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;
  let rPrime = 0;
  let gPrime = 0;
  let bPrime = 0;
  if (hue < 60) {
    [rPrime, gPrime, bPrime] = [c, x, 0];
  } else if (hue < 120) {
    [rPrime, gPrime, bPrime] = [x, c, 0];
  } else if (hue < 180) {
    [rPrime, gPrime, bPrime] = [0, c, x];
  } else if (hue < 240) {
    [rPrime, gPrime, bPrime] = [0, x, c];
  } else if (hue < 300) {
    [rPrime, gPrime, bPrime] = [x, 0, c];
  } else {
    [rPrime, gPrime, bPrime] = [c, 0, x];
  }
  return `#${byteHex((rPrime + m) * 255)}${byteHex((gPrime + m) * 255)}${byteHex((bPrime + m) * 255)}`;
}

export function formatColorAlpha(hex: string, alpha: number): string {
  const normalizedHex = /^#[0-9a-f]{6}$/i.test(hex.trim()) ? hex.trim().toLowerCase() : "#181d29";
  const roundedAlpha = Math.round(clamp01(alpha) * 100) / 100;
  if (roundedAlpha >= 0.995) {
    return normalizedHex;
  }
  const r = Number.parseInt(normalizedHex.slice(1, 3), 16);
  const g = Number.parseInt(normalizedHex.slice(3, 5), 16);
  const b = Number.parseInt(normalizedHex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${roundedAlpha})`;
}

function splitTopLevelCommaArgs(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let idx = 0; idx < text.length; idx += 1) {
    const ch = text[idx];
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth = Math.max(0, depth - 1);
    } else if (ch === "," && depth === 0) {
      parts.push(text.slice(start, idx).trim());
      start = idx + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts;
}

const DIRECTION_ANGLES: Readonly<Record<string, number>> = {
  "to bottom": 180,
  "to bottom left": 225,
  "to bottom right": 135,
  "to left": 270,
  "to right": 90,
  "to top": 0,
  "to top left": 315,
  "to top right": 45,
};

export function parseSurfaceBackground(value?: string): SurfaceBackgroundValue {
  const raw = (value ?? "").trim();
  const defaults: SurfaceBackgroundValue = {
    angle: 180,
    end: "rgba(10, 14, 24, 0.9)",
    mode: "solid",
    raw,
    solid: raw || "rgba(18, 22, 32, 0.86)",
    start: "rgba(30, 38, 58, 0.92)",
  };
  if (!raw) {
    return defaults;
  }
  const parsedSolid = parseColorAlpha(raw);
  if (parsedSolid.valid) {
    return {
      ...defaults,
      mode: "solid",
      solid: raw,
      start: raw,
    };
  }
  const gradMatch = /^linear-gradient\(\s*([\s\S]+)\s*\)$/i.exec(raw);
  if (gradMatch) {
    const args = splitTopLevelCommaArgs(gradMatch[1]);
    let angle = 180;
    let colorArgs = args;
    if (args.length >= 3) {
      const first = args[0].toLowerCase();
      const degMatch = /^(-?\d+(?:\.\d+)?)deg$/.exec(first);
      if (degMatch) {
        angle = Math.round(((Number.parseFloat(degMatch[1]) % 360) + 360) % 360);
        colorArgs = args.slice(1);
      } else if (first in DIRECTION_ANGLES) {
        angle = DIRECTION_ANGLES[first];
        colorArgs = args.slice(1);
      }
    }
    if (colorArgs.length === 2) {
      const stripStop = (stop: string) => stop.replace(/\s+\d+(?:\.\d+)?%$/, "").trim();
      const startColor = stripStop(colorArgs[0]);
      const endColor = stripStop(colorArgs[1]);
      if (parseColorAlpha(startColor).valid && parseColorAlpha(endColor).valid) {
        return {
          ...defaults,
          angle,
          end: endColor,
          mode: "gradient",
          solid: startColor,
          start: startColor,
        };
      }
    }
  }
  return {
    ...defaults,
    mode: "custom",
  };
}

export function buildSurfaceBackground(
  state: Pick<SurfaceBackgroundValue, "mode" | "solid" | "angle" | "start" | "end" | "raw">,
): string {
  if (state.mode === "solid") {
    return state.solid;
  }
  if (state.mode === "gradient") {
    const normalizedAngle = Math.round(((state.angle % 360) + 360) % 360);
    return `linear-gradient(${normalizedAngle}deg, ${state.start}, ${state.end})`;
  }
  return state.raw;
}
