import type { ChatThemeAssetKind, ChatThemeManifest, ChatThemeTokens } from "../../../../shared/theme/chatTheme";
import type { StudioSectionId } from "../ChatThemePreview";

export const THEME_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

const IMAGE_EXTS = new Set(["gif", "jpeg", "jpg", "png", "svg", "webp"]);
const FONT_EXTS = new Set(["otf", "ttf", "woff", "woff2"]);
const AUDIO_EXTS = new Set(["mp3", "ogg", "wav"]);

export function inferAssetKind(filenameOrPath: string): ChatThemeAssetKind {
  const dot = filenameOrPath.lastIndexOf(".");
  const ext = dot >= 0 ? filenameOrPath.slice(dot + 1).toLowerCase() : "";
  if (FONT_EXTS.has(ext)) {
    return "font";
  }
  if (AUDIO_EXTS.has(ext)) {
    return "audio";
  }
  if (IMAGE_EXTS.has(ext)) {
    return "image";
  }
  return "image";
}

export function normalizeRelAssetPath(rawPath: string, fallbackName: string): string {
  const cleaned = rawPath
    .trim()
    .replaceAll("\\", "/")
    .split("/")
    .filter((part) => part && part !== "." && part !== "..")
    .join("/");
  return cleaned || `assets/${fallbackName.replaceAll(/[^\w.-]+/g, "_")}`;
}

export function createPreviewBlobUrl(file: File): string {
  if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
    return URL.createObjectURL(file);
  }
  return "";
}

export function revokePreviewBlobUrl(url: string): void {
  if (url.startsWith("blob:") && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
    URL.revokeObjectURL(url);
  }
}

export function cloneManifest(manifest: ChatThemeManifest): ChatThemeManifest {
  return JSON.parse(JSON.stringify(manifest)) as ChatThemeManifest;
}

function cleanEmptyFields<T extends Record<string, unknown>>(obj: T): Record<string, unknown> | undefined {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === "") {
      continue;
    }
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      const nested = cleanEmptyFields(value as Record<string, unknown>);
      if (nested) {
        next[key] = nested;
      }
      continue;
    }
    next[key] = value;
  }
  return Object.keys(next).length ? next : undefined;
}

export function sanitizeManifestForSave(manifest: ChatThemeManifest): ChatThemeManifest {
  const next = cloneManifest(manifest);
  const tokens: ChatThemeTokens = {};
  const rawTokens = next.tokens as Record<string, unknown>;
  for (const key of [
    "global",
    "dialog",
    "options",
    "input",
    "toolbar",
    "send",
    "name",
    "typewriter",
    "topTools",
    "status",
  ] as const) {
    const val = rawTokens[key];
    if (val && typeof val === "object" && !Array.isArray(val)) {
      const cleaned = cleanEmptyFields(val as Record<string, unknown>);
      if (cleaned) {
        (tokens as Record<string, unknown>)[key] = cleaned;
      }
    }
  }
  if (Array.isArray(next.tokens.fonts) && next.tokens.fonts.length) {
    const validFonts = next.tokens.fonts.filter((font) => font.family.trim() && font.src.trim());
    if (validFonts.length) {
      tokens.fonts = validFonts;
    }
  }
  next.tokens = tokens;
  if (!next.author?.trim()) {
    delete next.author;
  }
  if (!next.version?.trim()) {
    delete next.version;
  }
  if (!next.preview?.trim()) {
    delete next.preview;
  }
  if (next.description && !Object.keys(next.description).length) {
    delete next.description;
  }
  return next;
}

export function customThemeId(baseId: string, ids: Set<string>) {
  const base = `${baseId.replace(/-custom(?:-\d+)?$/, "")}-custom`;
  if (!ids.has(base)) {
    return base;
  }
  let suffix = 2;
  while (ids.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

export function computeModifiedSections(
  draft: ChatThemeManifest | null,
  original: ChatThemeManifest | null,
): Set<StudioSectionId> {
  const changed = new Set<StudioSectionId>();
  if (!draft || !original) {
    return changed;
  }
  const differs = (a: unknown, b: unknown) => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
  if (
    differs(draft.id, original.id) ||
    differs(draft.name, original.name) ||
    differs(draft.author, original.author) ||
    differs(draft.version, original.version) ||
    differs(draft.description, original.description) ||
    differs(draft.preview, original.preview)
  ) {
    changed.add("metadata");
  }
  if (differs(draft.tokens.global, original.tokens.global) || differs(draft.tokens.fonts, original.tokens.fonts)) {
    changed.add("global");
  }
  for (const block of ["dialog", "name", "options", "input", "send", "toolbar", "topTools", "status"] as const) {
    if (differs(draft.tokens[block], original.tokens[block])) {
      changed.add(block);
    }
  }
  if (differs(draft.tokens.typewriter, original.tokens.typewriter)) {
    changed.add("typewriter");
  }
  return changed;
}

export function restoreSectionFromOriginal(
  current: ChatThemeManifest,
  original: ChatThemeManifest,
  section: StudioSectionId,
): ChatThemeManifest {
  const base = cloneManifest(original);
  if (section === "metadata") {
    return {
      ...current,
      author: base.author,
      description: base.description,
      id: base.id,
      name: base.name,
      preview: base.preview,
      version: base.version,
    };
  }
  if (section === "global") {
    return {
      ...current,
      tokens: { ...current.tokens, fonts: base.tokens.fonts, global: base.tokens.global },
    };
  }
  const nextTokens = { ...current.tokens };
  if (base.tokens[section] !== undefined) {
    (nextTokens as Record<string, unknown>)[section] = base.tokens[section];
  } else {
    delete (nextTokens as Record<string, unknown>)[section];
  }
  return { ...current, tokens: nextTokens };
}

export function patchTokenGroup(
  current: ChatThemeManifest,
  group: string,
  patch: Record<string, unknown>,
): ChatThemeManifest {
  const tokensRecord = current.tokens as Record<string, unknown>;
  const previous = (tokensRecord[group] ?? {}) as Record<string, unknown>;
  return {
    ...current,
    tokens: {
      ...current.tokens,
      [group]: { ...previous, ...patch },
    },
  };
}

export function clearTokenGroupFields(current: ChatThemeManifest, group: string, fields: string[]): ChatThemeManifest {
  const tokensRecord = current.tokens as Record<string, unknown>;
  const nextGroup = { ...((tokensRecord[group] ?? {}) as Record<string, unknown>) };
  for (const field of fields) {
    delete nextGroup[field];
  }
  return {
    ...current,
    tokens: {
      ...current.tokens,
      [group]: nextGroup,
    },
  };
}

export function revokePendingAssetMap(items: ReadonlyMap<string, { blobUrl: string }>): void {
  for (const entry of items.values()) {
    revokePreviewBlobUrl(entry.blobUrl);
  }
}

export function triggerFileDownload(url: string, filename: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function buildEditableManifestDraft(
  manifest: ChatThemeManifest,
  options: { customName?: string; existingIds: Set<string>; isBuiltin: boolean; language: string },
): ChatThemeManifest {
  const next = cloneManifest(manifest);
  if (options.isBuiltin) {
    next.id = customThemeId(manifest.id, options.existingIds);
    next.name = {
      ...next.name,
      [options.language]: options.customName || manifest.id,
    };
    next.author = "";
    next.version = "1.0.0";
    delete next.preview;
    delete next.description;
  }
  return next;
}
