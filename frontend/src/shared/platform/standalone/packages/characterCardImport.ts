import { numberedTags } from "../../../assets/assetText";
import { TAG_PREFIX_SPRITE } from "../../../constants";
import { SELF_PERSONA_NAME, SELF_PERSONA_SPRITE_PREFIX } from "../../../playerCharacterOptions";
import type { Character, Sprite } from "../../slices/characterTypes";
import type { ImportedCharacter, ImportedLorebookSummary } from "../../slices/characterImportTypes";
import { PlatformRequestError } from "../../errors";
import { putVfsBlob } from "../storage/vfsBlobRegistry";
import { DEFAULT_CHARACTER_COLOR, resolvePrefixConflict, textDecoder, toBytes } from "./charPackageAssets";
import {
  SPRITE_ASSET_TYPES,
  buildCardBrief,
  buildCardSetting,
  parseCardDict,
  type ParsedCard,
} from "./characterCardParser";
import {
  MAX_CARD_ASSET_BYTES,
  MAX_CARD_TOTAL_BYTES,
  SUPPORTED_IMAGE_EXTS,
  decodeBase64,
  decodeCardJson,
  decodeCardTextBytes,
  decodeDataUri,
  extractPngTextChunks,
  isPngBytes,
  looksLikeJsonObjectBytes,
} from "./pngChunkReader";
import { sanitizeZipMemberPath, unzipEntries } from "./zipCodec";

export { isPngBytes, extractPngTextChunks };

const SUPPORTED_EXTS = SUPPORTED_IMAGE_EXTS;
const MAX_CHARX_ASSET_BYTES = MAX_CARD_ASSET_BYTES;
const MAX_CHARX_SPRITES = 200;

interface ExtractedImage {
  filename: string;
  tag: string;
  bytes: Uint8Array;
  mimeType: string;
  isMain: boolean;
}

function mimeForExt(ext: string): string {
  const clean = ext === "jpg" ? "jpeg" : ext;
  return `image/${clean || "png"}`;
}

function resolveCaseInsensitiveName(raw: string, existingNames: Set<string>): string {
  const base = raw.trim() || "Character";
  const used = new Set([...existingNames].map((n) => n.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  let count = 1;
  let candidate = `${base}（${count}）`;
  while (used.has(candidate.toLowerCase())) {
    count += 1;
    candidate = `${base}（${count}）`;
  }
  return candidate;
}

function suggestPrefix(rawName: string, existingPrefixes: Set<string>): string {
  const slug =
    rawName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "char";
  return resolvePrefixConflict(slug === SELF_PERSONA_SPRITE_PREFIX ? "char" : slug, existingPrefixes);
}

function stemName(name: string): string {
  const idx = name.lastIndexOf(".");
  return idx > 0 ? name.slice(0, idx) : name;
}

export async function importCharacterCardFromZipEntries(
  entries: Map<string, Uint8Array>,
  existingCharacters: Character[],
  filename = "card.charx",
  maxTotalBytes = MAX_CARD_TOTAL_BYTES,
): Promise<ImportedCharacter[]> {
  let cardEntry: Uint8Array | undefined = entries.get("card.json");
  if (!cardEntry) {
    for (const [k, v] of entries) {
      if (k.toLowerCase() === "card.json") {
        cardEntry = v;
        break;
      }
    }
  }
  if (!cardEntry) {
    throw new PlatformRequestError(
      `Missing card.json in .charx: ${filename}`,
      400,
      "character_card_charx_missing_card",
      { filename },
    );
  }
  let payload: unknown;
  try {
    payload = JSON.parse(decodeCardTextBytes(cardEntry, filename));
  } catch (err) {
    if (err instanceof PlatformRequestError) throw err;
    throw new PlatformRequestError(`Invalid card.json in ${filename}`, 400, "character_card_invalid_payload", {
      filename,
    });
  }
  const card = parseCardDict(payload, stemName(filename), "charx", filename);
  const lowerMap = new Map<string, Uint8Array>();
  for (const [k, v] of entries) lowerMap.set(k.toLowerCase(), v);

  const images: ExtractedImage[] = [];
  const ordered = card.assets
    .filter((a) => SPRITE_ASSET_TYPES.has(a.type))
    .sort((a, b) => {
      const ra = a.type === "icon" && a.name.toLowerCase() === "main" ? 0 : a.type === "icon" ? 1 : 2;
      const rb = b.type === "icon" && b.name.toLowerCase() === "main" ? 0 : b.type === "icon" ? 1 : 2;
      return ra - rb;
    });
  const seen = new Set<string>();
  let totalBytes = 0;
  for (let idx = 0; idx < ordered.length && images.length < MAX_CHARX_SPRITES; idx += 1) {
    const remaining = maxTotalBytes - totalBytes;
    if (remaining <= 0) break;
    const asset = ordered[idx];
    const lowerUri = asset.uri.toLowerCase();
    if (lowerUri.startsWith("http://") || lowerUri.startsWith("https://") || lowerUri.startsWith("ccdefault:"))
      continue;
    const isMain = asset.type === "icon" && (asset.name.toLowerCase() === "main" || !images.some((i) => i.isMain));
    if (asset.uri.startsWith("data:")) {
      const dec = decodeDataUri(asset.uri, Math.min(MAX_CHARX_ASSET_BYTES, remaining));
      if (dec) {
        images.push({
          filename: `${isMain ? "main" : asset.name || `sprite_${idx + 1}`}.${dec.ext}`,
          tag: isMain ? "default" : asset.name || `sprite_${idx + 1}`,
          bytes: dec.bytes,
          mimeType: mimeForExt(dec.ext),
          isMain,
        });
        totalBytes += dec.bytes.byteLength;
      }
      continue;
    }
    const stripped = lowerUri.startsWith("embeded://")
      ? asset.uri.slice(10)
      : lowerUri.startsWith("embedded://")
        ? asset.uri.slice(11)
        : lowerUri.startsWith("__asset:")
          ? asset.uri.slice(8)
          : "";
    if (!stripped) continue;
    let relPath = "";
    try {
      relPath = sanitizeZipMemberPath(stripped);
    } catch {
      continue;
    }
    if (!relPath || seen.has(relPath.toLowerCase())) continue;
    const member = entries.get(relPath) ?? lowerMap.get(relPath.toLowerCase());
    if (!member || member.byteLength === 0 || member.byteLength > Math.min(MAX_CHARX_ASSET_BYTES, remaining)) continue;
    const ext = asset.ext || relPath.split(".").pop()?.toLowerCase() || "png";
    if (!SUPPORTED_EXTS.has(ext)) continue;
    seen.add(relPath.toLowerCase());
    const base = relPath.split("/").pop() ?? "";
    images.push({
      filename: `${isMain ? "main" : asset.name || stemName(base)}.${ext}`,
      tag: isMain ? "default" : asset.name || stemName(base),
      bytes: member,
      mimeType: mimeForExt(ext),
      isMain,
    });
    totalBytes += member.byteLength;
  }
  if (images.length === 0) {
    const candidates: Array<{ priority: number; relKey: string; member: Uint8Array; ext: string }> = [];
    for (const [relKey, member] of entries) {
      const parts = relKey.split("/");
      if (parts.length < 3 || parts[0].toLowerCase() !== "assets") continue;
      const assetType = parts[1].toLowerCase();
      if (!SPRITE_ASSET_TYPES.has(assetType)) continue;
      const ext = relKey.split(".").pop()?.toLowerCase() ?? "";
      if (!SUPPORTED_EXTS.has(ext) || member.byteLength === 0 || member.byteLength > MAX_CHARX_ASSET_BYTES) continue;
      const stem = stemName(parts[parts.length - 1]).toLowerCase();
      const priority = assetType === "icon" && stem === "main" ? 0 : assetType === "icon" ? 1 : 2;
      candidates.push({ priority, relKey, member, ext });
    }
    candidates.sort((a, b) => a.priority - b.priority || a.relKey.localeCompare(b.relKey));
    let fallbackBytes = 0;
    for (const cand of candidates) {
      const remaining = maxTotalBytes - fallbackBytes;
      if (images.length >= MAX_CHARX_SPRITES || remaining <= 0) break;
      if (cand.member.byteLength > remaining) continue;
      const base = stemName(cand.relKey.split("/").pop() ?? "sprite");
      const isMain = cand.priority === 0;
      images.push({
        filename: `${isMain ? "main" : base}.${cand.ext}`,
        tag: isMain ? "default" : base,
        bytes: cand.member,
        mimeType: mimeForExt(cand.ext),
        isMain,
      });
      fallbackBytes += cand.member.byteLength;
    }
  }
  return finalizeImportedCard(card, images, existingCharacters);
}

function parseJsonCardOrThrow(bytes: Uint8Array, filename: string): unknown {
  const trimmed = decodeCardTextBytes(bytes, filename).trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    throw new PlatformRequestError(
      `Invalid JSON in character card: ${filename}`,
      400,
      "character_card_invalid_payload",
      { filename },
    );
  }
}

async function finalizeImportedCard(
  card: ParsedCard,
  images: ExtractedImage[],
  existingCharacters: Character[],
): Promise<ImportedCharacter[]> {
  const existingNames = new Set([SELF_PERSONA_NAME, ...existingCharacters.map((c) => c.name)]);
  const existingPrefixes = new Set([
    SELF_PERSONA_SPRITE_PREFIX,
    "user_self",
    ...existingCharacters.map((c) => c.sprite_prefix),
  ]);
  const newName = resolveCaseInsensitiveName(card.name, existingNames);
  const newPrefix = suggestPrefix(card.name, existingPrefixes);
  const sprites: Sprite[] = [];
  const tags: string[] = [];

  for (let i = 0; i < images.length; i += 1) {
    const img = images[i];
    const safeName = img.filename.replace(/[^a-zA-Z0-9._-]+/g, "_") || `sprite_${i + 1}.png`;
    const vfsPath = `vfs://characters/${newPrefix}/sprites/${i}_${safeName}`;
    await putVfsBlob(vfsPath, img.bytes, { mimeType: img.mimeType, persist: true });
    sprites.push({ path: vfsPath });
    tags.push(img.tag || "default");
  }

  const lorebookSummary: ImportedLorebookSummary | null =
    card.characterBook && card.characterBook.entries.length > 0
      ? {
          status: "skipped_unavailable",
          knowledgeId: null,
          entryCount: card.characterBook.entries.length,
          savedCount: 0,
          duplicateCount: 0,
          bound: false,
          reason: "standalone",
        }
      : null;

  return [
    {
      avatar_type: "static",
      avatars: {},
      id: `card_${crypto.randomUUID?.() ?? Date.now()}`,
      name: newName,
      color: DEFAULT_CHARACTER_COLOR,
      pronunciation_map: {},
      speech_speed: 1,
      speech_volume: 1,
      sprite_prefix: newPrefix,
      sprite_scale: 1,
      sprites,
      emotion_tags: sprites.length > 0 ? numberedTags(TAG_PREFIX_SPRITE, tags) : "",
      character_setting: buildCardSetting(card, newName),
      character_brief: buildCardBrief(card, newName),
      voice_references: [],
      import_meta: { sourceFormat: card.sourceFormat, spriteCount: sprites.length, lorebook: lorebookSummary },
    },
  ];
}

export async function importCharacterCard(
  source: File | Blob | ArrayBuffer | Uint8Array,
  existingCharacters: Character[],
  filenameHint?: string,
): Promise<ImportedCharacter[]> {
  const filename = filenameHint ?? (typeof File !== "undefined" && source instanceof File ? source.name : "card");
  const lower = filename.toLowerCase();
  const bytes = await toBytes(source);

  if (lower.endsWith(".charx")) {
    let entries: Map<string, Uint8Array>;
    try {
      entries = await unzipEntries(bytes);
    } catch {
      throw new PlatformRequestError(`Invalid .charx archive: ${filename}`, 400, "character_card_charx_invalid", {
        filename,
      });
    }
    return importCharacterCardFromZipEntries(entries, existingCharacters, filename);
  }

  if (lower.endsWith(".png") || lower.endsWith(".apng") || isPngBytes(bytes)) {
    const chunks = await extractPngTextChunks(bytes, filename);
    const rawMeta = chunks.get("ccv3") ?? chunks.get("chara");
    if (!rawMeta) {
      throw new PlatformRequestError(
        `PNG missing Character Card metadata: ${filename}`,
        400,
        "character_card_missing_metadata",
        { filename },
      );
    }
    const card = parseCardDict(decodeCardJson(rawMeta, filename), stemName(filename), "png", filename);
    const images: ExtractedImage[] = [
      { filename: "main.png", tag: "default", bytes, mimeType: "image/png", isMain: true },
    ];
    let totalBytes = 0;
    for (let idx = 0; idx < card.assets.length && images.length < MAX_CHARX_SPRITES; idx += 1) {
      const remaining = MAX_CARD_TOTAL_BYTES - totalBytes;
      if (remaining <= 0) break;
      const asset = card.assets[idx];
      const lowerUri = asset.uri.toLowerCase();
      if (
        !SPRITE_ASSET_TYPES.has(asset.type) ||
        lowerUri.startsWith("http://") ||
        lowerUri.startsWith("https://") ||
        lowerUri.startsWith("ccdefault:")
      )
        continue;
      if (asset.uri.startsWith("data:")) {
        const dec = decodeDataUri(asset.uri, Math.min(MAX_CHARX_ASSET_BYTES, remaining));
        if (dec) {
          images.push({
            filename: `${asset.name || `sprite_${idx + 1}`}.${dec.ext}`,
            tag: asset.name || `sprite_${idx + 1}`,
            bytes: dec.bytes,
            mimeType: mimeForExt(dec.ext),
            isMain: false,
          });
          totalBytes += dec.bytes.byteLength;
        }
        continue;
      }
      if (lowerUri.startsWith("__asset:")) {
        const key = asset.uri.slice(8).replace(/^\/+/, "");
        const rawChunk = chunks.get(`chara-ext-asset_:${key}`) ?? chunks.get(`chara-ext-asset_:${key.toLowerCase()}`);
        if (!rawChunk) continue;
        const decoded = decodeBase64(textDecoder.decode(rawChunk));
        if (!decoded || decoded.byteLength === 0 || decoded.byteLength > Math.min(MAX_CHARX_ASSET_BYTES, remaining))
          continue;
        const ext = asset.ext || key.split(".").pop()?.toLowerCase() || "png";
        if (!SUPPORTED_EXTS.has(ext)) continue;
        images.push({
          filename: `${asset.name || `sprite_${idx + 1}`}.${ext}`,
          tag: asset.name || `sprite_${idx + 1}`,
          bytes: decoded,
          mimeType: mimeForExt(ext),
          isMain: false,
        });
        totalBytes += decoded.byteLength;
      }
    }
    return finalizeImportedCard(card, images, existingCharacters);
  }

  if (lower.endsWith(".json") || looksLikeJsonObjectBytes(bytes)) {
    const parsed = parseJsonCardOrThrow(bytes, filename);
    const card = parseCardDict(parsed, stemName(filename), "json", filename);
    const images: ExtractedImage[] = [];
    let totalBytes = 0;
    for (let idx = 0; idx < card.assets.length && images.length < MAX_CHARX_SPRITES; idx += 1) {
      const remaining = MAX_CARD_TOTAL_BYTES - totalBytes;
      if (remaining <= 0) break;
      const asset = card.assets[idx];
      if (!SPRITE_ASSET_TYPES.has(asset.type) || !asset.uri.startsWith("data:")) continue;
      const dec = decodeDataUri(asset.uri, Math.min(MAX_CHARX_ASSET_BYTES, remaining));
      if (dec) {
        const isMain = asset.type === "icon" && (asset.name.toLowerCase() === "main" || !images.some((i) => i.isMain));
        images.push({
          filename: `${isMain ? "main" : asset.name || `sprite_${idx + 1}`}.${dec.ext}`,
          tag: isMain ? "default" : asset.name || `sprite_${idx + 1}`,
          bytes: dec.bytes,
          mimeType: mimeForExt(dec.ext),
          isMain,
        });
        totalBytes += dec.bytes.byteLength;
      }
    }
    return finalizeImportedCard(card, images, existingCharacters);
  }

  throw new PlatformRequestError(
    `Unsupported character file format: ${filename}`,
    400,
    "character_card_unsupported_format",
    { filename },
  );
}
