import { PlatformRequestError } from "../../errors";
import { textDecoder } from "./charPackageAssets";

export const SUPPORTED_IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "gif", "apng", "avif", "bmp"]);
export const MAX_CARD_ASSET_BYTES = 32 * 1024 * 1024;
const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function isPngBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PNG_SIG.byteLength) return false;
  for (let i = 0; i < PNG_SIG.byteLength; i += 1) {
    if (bytes[i] !== PNG_SIG[i]) return false;
  }
  return true;
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

function chunkTypeAscii(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

async function inflateZlib(compressed: Uint8Array, filename: string): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new PlatformRequestError(
      `Compressed PNG chunk unsupported for ${filename}`,
      400,
      "character_card_invalid_png",
      { filename },
    );
  }
  try {
    const stream = new Blob([compressed as unknown as BlobPart])
      .stream()
      .pipeThrough(new DecompressionStream("deflate"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    throw new PlatformRequestError(
      `Invalid compressed PNG metadata in ${filename}`,
      400,
      "character_card_invalid_png",
      { filename },
    );
  }
}

export async function extractPngTextChunks(bytes: Uint8Array, filename = "card.png"): Promise<Map<string, Uint8Array>> {
  if (!isPngBytes(bytes)) {
    throw new PlatformRequestError(`Invalid PNG signature: ${filename}`, 400, "character_card_invalid_png", {
      filename,
    });
  }
  const chunks = new Map<string, Uint8Array>();
  let pos = 8;
  let sawIend = false;
  while (pos < bytes.byteLength) {
    if (pos + 12 > bytes.byteLength) {
      throw new PlatformRequestError(`Truncated PNG chunk in ${filename}`, 400, "character_card_invalid_png", {
        filename,
      });
    }
    const length = readUint32BE(bytes, pos);
    const type = chunkTypeAscii(bytes, pos + 4);
    const endData = pos + 8 + length;
    const endCrc = endData + 4;
    if (endCrc > bytes.byteLength) {
      throw new PlatformRequestError(`Truncated PNG chunk body in ${filename}`, 400, "character_card_invalid_png", {
        filename,
      });
    }
    const data = bytes.subarray(pos + 8, endData);
    pos = endCrc;
    if (type === "IEND") {
      sawIend = true;
      break;
    }
    const store = (kw: string, val: Uint8Array) => {
      const lower = kw.toLowerCase();
      if (lower === "ccv3" || lower === "chara") {
        chunks.set(lower, val);
      } else if (lower.startsWith("chara-ext-asset_:")) {
        const suffix = kw.slice("chara-ext-asset_:".length);
        chunks.set(`chara-ext-asset_:${suffix}`, val);
        chunks.set(`chara-ext-asset_:${suffix.toLowerCase()}`, val);
      } else {
        chunks.set(kw, val);
      }
    };
    if (type === "tEXt") {
      const sep = data.indexOf(0);
      if (sep > 0) store(textDecoder.decode(data.subarray(0, sep)).trim(), data.subarray(sep + 1));
    } else if (type === "zTXt") {
      const sep = data.indexOf(0);
      if (sep > 0 && sep + 2 <= data.byteLength && data[sep + 1] === 0) {
        const kw = textDecoder.decode(data.subarray(0, sep)).trim();
        store(kw, await inflateZlib(data.subarray(sep + 2), filename));
      }
    } else if (type === "iTXt") {
      const sep1 = data.indexOf(0);
      if (sep1 <= 0 || sep1 + 3 > data.byteLength) continue;
      const kw = textDecoder.decode(data.subarray(0, sep1)).trim();
      const compFlag = data[sep1 + 1];
      const compMethod = data[sep1 + 2];
      const sep2 = data.indexOf(0, sep1 + 3);
      if (sep2 < 0) continue;
      const sep3 = data.indexOf(0, sep2 + 1);
      if (sep3 < 0) continue;
      let rawText = data.subarray(sep3 + 1);
      if (compFlag === 1) {
        if (compMethod !== 0) continue;
        rawText = await inflateZlib(rawText, filename);
      }
      store(kw, rawText);
    }
  }
  if (!sawIend) {
    throw new PlatformRequestError(`Missing PNG IEND chunk in ${filename}`, 400, "character_card_invalid_png", {
      filename,
    });
  }
  return chunks;
}

export function decodeBase64(text: string): Uint8Array | null {
  const clean = text.replace(/\s+/g, "");
  if (!clean) return null;
  try {
    const padded = clean + "=".repeat((4 - (clean.length % 4)) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export function decodeCardJson(rawBytes: Uint8Array, filename: string): Record<string, unknown> {
  const rawText = textDecoder
    .decode(rawBytes)
    .replace(/^\uFEFF/, "")
    .trim();
  const b64Bytes = decodeBase64(rawText);
  if (b64Bytes) {
    try {
      const parsed = JSON.parse(textDecoder.decode(b64Bytes).replace(/^\uFEFF/, ""));
      if (isRecord(parsed)) return parsed;
    } catch {
      // Fallback to raw JSON text check
    }
  }
  if (rawText.startsWith("{")) {
    try {
      const parsed = JSON.parse(rawText);
      if (isRecord(parsed)) return parsed;
    } catch {
      // Fall through to structured error
    }
  }
  throw new PlatformRequestError(
    `Invalid character card payload in ${filename}`,
    400,
    "character_card_invalid_payload",
    {
      filename,
    },
  );
}

export function decodeDataUri(uri: string): { bytes: Uint8Array; ext: string } | null {
  const m = /^data:image\/([a-zA-Z0-9.+-]+)(?:;[^,]*)?;base64,([\s\S]+)$/i.exec(uri.trim());
  if (!m) return null;
  const sub = m[1].toLowerCase();
  const ext = sub === "jpeg" ? "jpg" : sub;
  if (!SUPPORTED_IMAGE_EXTS.has(ext)) return null;
  const bytes = decodeBase64(m[2]);
  if (!bytes || bytes.byteLength === 0 || bytes.byteLength > MAX_CARD_ASSET_BYTES) return null;
  return { bytes, ext };
}
