import { PlatformRequestError } from "../../errors";
import { textDecoder } from "./charPackageAssets";

export const SUPPORTED_IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "gif", "apng", "avif", "bmp"]);
export const MAX_CARD_ASSET_BYTES = 32 * 1024 * 1024;
export const MAX_CARD_TOTAL_BYTES = 128 * 1024 * 1024;
export const MAX_PNG_TEXT_DECOMPRESSED_BYTES = 16 * 1024 * 1024;
export const MAX_PNG_TOTAL_TEXT_BYTES = 64 * 1024 * 1024;
export const MAX_PNG_TEXT_CHUNKS = 256;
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

function isCardTextKeyword(keyword: string): boolean {
  const lower = keyword.toLowerCase();
  return lower === "ccv3" || lower === "chara" || lower.startsWith("chara-ext-asset_:");
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

function chunkTypeAscii(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

async function inflateZlib(compressed: Uint8Array, filename: string, maxBytes: number): Promise<Uint8Array> {
  if (maxBytes <= 0) {
    throw new PlatformRequestError(
      `PNG metadata exceeds maximum size in ${filename}`,
      400,
      "character_card_invalid_png",
      {
        filename,
      },
    );
  }
  if (typeof DecompressionStream === "undefined") {
    throw new PlatformRequestError(
      `Compressed PNG chunk unsupported for ${filename}`,
      400,
      "character_card_invalid_png",
      { filename },
    );
  }
  const stream = new DecompressionStream("deflate") as unknown as TransformStream<Uint8Array, Uint8Array>;
  const writer = stream.writable.getWriter();
  const safeCopy = new Uint8Array(compressed.byteLength);
  safeCopy.set(compressed);
  const writePromise = writer.write(safeCopy).then(() => writer.close());
  writePromise.catch(() => {
    // Handled if reader aborts early due to size bounds
  });

  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let totalLength = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalLength += value.byteLength;
        if (totalLength > maxBytes) {
          await Promise.allSettled([reader.cancel(), writer.abort()]);
          throw new PlatformRequestError(
            `PNG metadata exceeds maximum size in ${filename}`,
            400,
            "character_card_invalid_png",
            { filename },
          );
        }
        chunks.push(value);
      }
    }
    await writePromise;
  } catch (err) {
    if (err instanceof PlatformRequestError) throw err;
    await Promise.allSettled([reader.cancel(), writer.abort()]);
    throw new PlatformRequestError(
      `Invalid compressed PNG metadata in ${filename}`,
      400,
      "character_card_invalid_png",
      { filename },
    );
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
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
  let cardChunkCount = 0;
  let totalTextBytes = 0;

  const store = (kw: string, val: Uint8Array) => {
    const lower = kw.toLowerCase();
    if (lower === "ccv3" || lower === "chara") {
      chunks.set(lower, val);
    } else if (lower.startsWith("chara-ext-asset_:")) {
      const suffix = kw.slice("chara-ext-asset_:".length);
      chunks.set(`chara-ext-asset_:${suffix}`, val);
      chunks.set(`chara-ext-asset_:${suffix.toLowerCase()}`, val);
    }
  };

  const nextBudget = (): number => {
    cardChunkCount += 1;
    if (cardChunkCount > MAX_PNG_TEXT_CHUNKS) {
      throw new PlatformRequestError(`Too many PNG metadata chunks in ${filename}`, 400, "character_card_invalid_png", {
        filename,
      });
    }
    return Math.min(MAX_PNG_TEXT_DECOMPRESSED_BYTES, MAX_PNG_TOTAL_TEXT_BYTES - totalTextBytes);
  };

  const recordChunk = (kw: string, val: Uint8Array, chunkLimit: number) => {
    if (val.byteLength > chunkLimit) {
      throw new PlatformRequestError(
        `PNG metadata exceeds maximum size in ${filename}`,
        400,
        "character_card_invalid_png",
        { filename },
      );
    }
    totalTextBytes += val.byteLength;
    store(kw, val);
  };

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
    if (type === "tEXt") {
      const sep = data.indexOf(0);
      if (sep > 0) {
        const kw = textDecoder.decode(data.subarray(0, sep)).trim();
        if (!isCardTextKeyword(kw)) continue;
        const limit = nextBudget();
        recordChunk(kw, data.subarray(sep + 1), limit);
      }
    } else if (type === "zTXt") {
      const sep = data.indexOf(0);
      if (sep > 0 && sep + 2 <= data.byteLength && data[sep + 1] === 0) {
        const kw = textDecoder.decode(data.subarray(0, sep)).trim();
        if (!isCardTextKeyword(kw)) continue;
        const limit = nextBudget();
        const inflated = await inflateZlib(data.subarray(sep + 2), filename, limit);
        recordChunk(kw, inflated, limit);
      }
    } else if (type === "iTXt") {
      const sep1 = data.indexOf(0);
      if (sep1 <= 0 || sep1 + 3 > data.byteLength) continue;
      const kw = textDecoder.decode(data.subarray(0, sep1)).trim();
      if (!isCardTextKeyword(kw)) continue;
      const compFlag = data[sep1 + 1];
      const compMethod = data[sep1 + 2];
      const sep2 = data.indexOf(0, sep1 + 3);
      if (sep2 < 0) continue;
      const sep3 = data.indexOf(0, sep2 + 1);
      if (sep3 < 0) continue;
      if (compFlag === 1 && compMethod !== 0) continue;
      const limit = nextBudget();
      let rawText = data.subarray(sep3 + 1);
      if (compFlag === 1) {
        rawText = await inflateZlib(rawText, filename, limit);
      }
      recordChunk(kw, rawText, limit);
    }
  }
  if (!sawIend) {
    throw new PlatformRequestError(`Missing PNG IEND chunk in ${filename}`, 400, "character_card_invalid_png", {
      filename,
    });
  }
  return chunks;
}

function stripLeadingBom(text: string): string {
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

export function looksLikeJsonObjectBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength >= 2) {
    const b0 = bytes[0];
    const b1 = bytes[1];
    if ((b0 === 0xff && b1 === 0xfe) || (b0 === 0xfe && b1 === 0xff)) {
      const evenLen = Math.min(bytes.byteLength, 64) & ~1;
      const encoding = b0 === 0xff ? "utf-16le" : "utf-16be";
      const head = stripLeadingBom(
        new TextDecoder(encoding, { fatal: false }).decode(bytes.subarray(0, evenLen)),
      ).trimStart();
      return head.startsWith("{");
    }
  }
  const head = stripLeadingBom(textDecoder.decode(bytes.subarray(0, 64))).trimStart();
  return head.startsWith("{");
}

export function decodeCardTextBytes(bytes: Uint8Array, filename: string): string {
  if (bytes.byteLength >= 2) {
    const b0 = bytes[0];
    const b1 = bytes[1];
    if (b0 === 0xff && b1 === 0xfe) {
      try {
        return stripLeadingBom(new TextDecoder("utf-16le", { fatal: true }).decode(bytes));
      } catch {
        throw new PlatformRequestError(
          `Cannot decode character card JSON: ${filename}`,
          400,
          "character_card_invalid_payload",
          { filename },
        );
      }
    }
    if (b0 === 0xfe && b1 === 0xff) {
      try {
        return stripLeadingBom(new TextDecoder("utf-16be", { fatal: true }).decode(bytes));
      } catch {
        throw new PlatformRequestError(
          `Cannot decode character card JSON: ${filename}`,
          400,
          "character_card_invalid_payload",
          { filename },
        );
      }
    }
  }
  for (const encoding of ["utf-8", "gb18030"] as const) {
    try {
      return stripLeadingBom(new TextDecoder(encoding, { fatal: true }).decode(bytes));
    } catch {
      continue;
    }
  }
  throw new PlatformRequestError(
    `Cannot decode character card JSON: ${filename}`,
    400,
    "character_card_invalid_payload",
    {
      filename,
    },
  );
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
  const rawText = stripLeadingBom(textDecoder.decode(rawBytes)).trim();
  const b64Bytes = decodeBase64(rawText);
  if (b64Bytes) {
    try {
      const parsed = JSON.parse(stripLeadingBom(textDecoder.decode(b64Bytes)));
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

export function decodeDataUri(uri: string, maxBytes = MAX_CARD_ASSET_BYTES): { bytes: Uint8Array; ext: string } | null {
  const limit = Math.min(MAX_CARD_ASSET_BYTES, maxBytes);
  if (limit <= 0) return null;
  const m = /^data:image\/([a-zA-Z0-9.+-]+)(?:;[^,]*)?;base64,([\s\S]+)$/i.exec(uri.trim());
  if (!m) return null;
  const sub = m[1].toLowerCase();
  const ext = sub === "jpeg" ? "jpg" : sub;
  if (!SUPPORTED_IMAGE_EXTS.has(ext)) return null;
  const bytes = decodeBase64(m[2]);
  if (!bytes || bytes.byteLength === 0 || bytes.byteLength > limit) return null;
  return { bytes, ext };
}
