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

/** Every token block a theme can write; a size tier takes the same ones except the typewriter. */
const SAVED_TOKEN_BLOCKS = [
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
  "panel",
] as const;

function cleanTokenBlocks(raw: Record<string, unknown>, blocks: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of blocks) {
    const val = raw[key];
    if (val && typeof val === "object" && !Array.isArray(val)) {
      const cleaned = cleanEmptyFields(val as Record<string, unknown>);
      if (cleaned) {
        out[key] = cleaned;
      }
    }
  }
  return out;
}

function cleanTiers(rawTiers: unknown): ChatThemeTokens["tiers"] | undefined {
  if (!rawTiers || typeof rawTiers !== "object" || Array.isArray(rawTiers)) {
    return undefined;
  }
  const tierBlocks = SAVED_TOKEN_BLOCKS.filter((block) => block !== "typewriter");
  const tiers: Record<string, Record<string, unknown>> = {};
  for (const [tier, blocks] of Object.entries(rawTiers as Record<string, unknown>)) {
    if (blocks && typeof blocks === "object" && !Array.isArray(blocks)) {
      const cleaned = cleanTokenBlocks(blocks as Record<string, unknown>, tierBlocks);
      if (Object.keys(cleaned).length) {
        tiers[tier] = cleaned;
      }
    }
  }
  return Object.keys(tiers).length ? (tiers as ChatThemeTokens["tiers"]) : undefined;
}

export function sanitizeManifestForSave(manifest: ChatThemeManifest): ChatThemeManifest {
  const next = cloneManifest(manifest);
  const rawTokens = next.tokens as Record<string, unknown>;
  const tokens = cleanTokenBlocks(rawTokens, SAVED_TOKEN_BLOCKS) as ChatThemeTokens;
  const tiers = cleanTiers(rawTokens.tiers);
  if (tiers) {
    tokens.tiers = tiers;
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

type TierBlocks = Record<string, Record<string, unknown> | undefined>;

/** Each tier's own value for one block, keyed by tier. */
function tierBlockValues(tokens: ChatThemeTokens, block: string): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const [tier, blocks] of Object.entries((tokens.tiers ?? {}) as TierBlocks)) {
    if (blocks?.[block] !== undefined) {
      values[tier] = blocks[block];
    }
  }
  return values;
}

/** Puts every tier's value for one block back to the original's, keeping the tiers' other blocks. */
function restoreTierBlock(current: ChatThemeTokens, original: ChatThemeTokens, block: string): ChatThemeTokens {
  const currentTiers = (current.tiers ?? {}) as TierBlocks;
  const originalTiers = (original.tiers ?? {}) as TierBlocks;
  const tiers: TierBlocks = {};
  for (const tier of new Set([...Object.keys(currentTiers), ...Object.keys(originalTiers)])) {
    const blocks: Record<string, unknown> = { ...currentTiers[tier] };
    const originalValue = originalTiers[tier]?.[block];
    if (originalValue !== undefined) {
      blocks[block] = originalValue;
    } else {
      delete blocks[block];
    }
    if (Object.keys(blocks).length) {
      tiers[tier] = blocks;
    }
  }
  const next = { ...current };
  if (Object.keys(tiers).length) {
    next.tiers = tiers as ChatThemeTokens["tiers"];
  } else {
    delete next.tiers;
  }
  return next;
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
  // A section also counts as changed when any size tier's own value for it changed.
  const blockDiffers = (block: string) =>
    differs((draft.tokens as Record<string, unknown>)[block], (original.tokens as Record<string, unknown>)[block]) ||
    differs(tierBlockValues(draft.tokens, block), tierBlockValues(original.tokens, block));
  if (blockDiffers("global") || differs(draft.tokens.fonts, original.tokens.fonts)) {
    changed.add("global");
  }
  for (const block of [
    "dialog",
    "name",
    "options",
    "input",
    "send",
    "toolbar",
    "topTools",
    "status",
    "panel",
  ] as const) {
    if (blockDiffers(block)) {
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
      tokens: {
        ...restoreTierBlock(current.tokens, base.tokens, "global"),
        fonts: base.tokens.fonts,
        global: base.tokens.global,
      },
    };
  }
  const nextTokens = restoreTierBlock(current.tokens, base.tokens, section);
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
