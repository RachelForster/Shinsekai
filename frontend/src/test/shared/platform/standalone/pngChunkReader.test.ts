import { beforeEach, describe, expect, it } from "vitest";

import { PlatformRequestError } from "../../../../shared/platform/errors";
import { importCharPackage } from "../../../../shared/platform/standalone/packages/charPackageCodec";
import {
  importCharacterCard,
  importCharacterCardFromZipEntries,
} from "../../../../shared/platform/standalone/packages/characterCardImport";
import {
  extractPngTextChunks,
  looksLikeJsonObjectBytes,
} from "../../../../shared/platform/standalone/packages/pngChunkReader";
import { zipEntries } from "../../../../shared/platform/standalone/packages/zipCodec";
import { clearAllStandaloneStorage } from "../../../../shared/platform/standalone/storage/indexedDbStore";
import { resetVfsRegistryForTests } from "../../../../shared/platform/standalone/storage/vfsBlobRegistry";

const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const encoder = new TextEncoder();

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, 0, false);
  return out;
}

function buildPngFromRawChunks(chunks: Uint8Array[]): Uint8Array {
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, 1, false);
  dv.setUint32(4, 1, false);
  ihdr[8] = 8;
  ihdr[9] = 2;

  const parts = [PNG_SIG, pngChunk("IHDR", ihdr), ...chunks, pngChunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function buildTextChunk(keyword: string, value: Uint8Array): Uint8Array {
  const kw = encoder.encode(keyword);
  const payload = new Uint8Array(kw.length + 1 + value.length);
  payload.set(kw, 0);
  payload[kw.length] = 0;
  payload.set(value, kw.length + 1);
  return pngChunk("tEXt", payload);
}

function buildZtxtChunk(keyword: string, compressedOrRaw: Uint8Array): Uint8Array {
  const kw = encoder.encode(keyword);
  const payload = new Uint8Array(kw.length + 2 + compressedOrRaw.length);
  payload.set(kw, 0);
  payload[kw.length] = 0;
  payload[kw.length + 1] = 0;
  payload.set(compressedOrRaw, kw.length + 2);
  return pngChunk("zTXt", payload);
}

function buildItxtChunk(keyword: string, payloadBytes: Uint8Array, compressed: boolean): Uint8Array {
  const kw = encoder.encode(keyword);
  const payload = new Uint8Array(kw.length + 5 + payloadBytes.length);
  payload.set(kw, 0);
  payload[kw.length] = 0;
  payload[kw.length + 1] = compressed ? 1 : 0;
  payload[kw.length + 2] = 0;
  payload[kw.length + 3] = 0;
  payload[kw.length + 4] = 0;
  payload.set(payloadBytes, kw.length + 5);
  return pngChunk("iTXt", payload);
}

async function deflateZlib(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream("deflate") as unknown as TransformStream<Uint8Array, Uint8Array>;
  const writer = stream.writable.getWriter();
  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  const writePromise = writer.write(safeCopy).then(() => writer.close());
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      chunks.push(value);
    }
  }
  await writePromise;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function encodeUtf16(text: string, littleEndian: boolean): Uint8Array {
  const out = new Uint8Array(2 + text.length * 2);
  out[0] = littleEndian ? 0xff : 0xfe;
  out[1] = littleEndian ? 0xfe : 0xff;
  const view = new DataView(out.buffer);
  for (let i = 0; i < text.length; i += 1) {
    view.setUint16(2 + i * 2, text.charCodeAt(i), littleEndian);
  }
  return out;
}

describe("standalone pngChunkReader security bounds and encoding parity", () => {
  beforeEach(async () => {
    resetVfsRegistryForTests();
    await clearAllStandaloneStorage();
  });

  it("ignores unrelated compressed chunks and keeps valid card zTXt/iTXt chunks", async () => {
    const compressedMeta = await deflateZlib(
      encoder.encode(JSON.stringify({ spec: "chara_card_v3", data: { name: "Ok" } })),
    );
    const pngBytes = buildPngFromRawChunks([
      buildZtxtChunk("Comment", encoder.encode("not-valid-zlib-ignored")),
      buildItxtChunk("Software", encoder.encode("also-ignored"), true),
      buildZtxtChunk("ccv3", compressedMeta),
    ]);

    const chunks = await extractPngTextChunks(pngBytes, "ignored.png");
    expect([...chunks.keys()]).toEqual(["ccv3"]);
  });

  it("rejects compressed PNG card chunks exceeding per-chunk or aggregate byte limits", async () => {
    const overChunkCompressed = await deflateZlib(new Uint8Array(16 * 1024 * 1024 + 1024));
    const overChunkPng = buildPngFromRawChunks([buildItxtChunk("ccv3", overChunkCompressed, true)]);
    await expect(extractPngTextChunks(overChunkPng, "huge_chunk.png")).rejects.toMatchObject({
      errorCode: "character_card_invalid_png",
    });

    const fourteenMiBCompressed = await deflateZlib(new Uint8Array(14 * 1024 * 1024));
    const overAggregatePng = buildPngFromRawChunks([
      buildZtxtChunk("ccv3", fourteenMiBCompressed),
      buildZtxtChunk("chara-ext-asset_:1.png", fourteenMiBCompressed),
      buildZtxtChunk("chara-ext-asset_:2.png", fourteenMiBCompressed),
      buildZtxtChunk("chara-ext-asset_:3.png", fourteenMiBCompressed),
      buildZtxtChunk("chara-ext-asset_:4.png", fourteenMiBCompressed),
    ]);
    await expect(extractPngTextChunks(overAggregatePng, "huge_total.png")).rejects.toMatchObject({
      errorCode: "character_card_invalid_png",
    });
  });

  it("rejects PNGs with more than MAX_PNG_TEXT_CHUNKS card metadata chunks", async () => {
    const rawChunks: Uint8Array[] = [];
    for (let i = 0; i < 257; i += 1) {
      rawChunks.push(buildTextChunk(`chara-ext-asset_:${i}.png`, encoder.encode("AA==")));
    }
    const pngBytes = buildPngFromRawChunks(rawChunks);
    await expect(extractPngTextChunks(pngBytes, "many_chunks.png")).rejects.toMatchObject({
      errorCode: "character_card_invalid_png",
    });
  });

  it("decodes UTF-16LE, UTF-16BE, and GB18030 cards in raw JSON, extensionless sniffing, and .charx", async () => {
    const jsonString = JSON.stringify({
      spec: "chara_card_v3",
      data: { name: "\u661f\u91ce", description: "Storyteller \u6d4b\u8bd5" },
    });
    for (const [label, encoded] of [
      ["u16le", encodeUtf16(jsonString, true)],
      ["u16be", encodeUtf16(jsonString, false)],
    ] as const) {
      const [fromJson] = await importCharacterCard(
        new File([encoded as unknown as BlobPart], `${label}.json`, { type: "application/json" }),
        [],
      );
      expect(fromJson.name).toBe("\u661f\u91ce");
      expect(fromJson.character_setting).toContain("\u6d4b\u8bd5");

      const [fromSniff] = await importCharPackage(
        new File([encoded as unknown as BlobPart], `${label}_blob`, { type: "application/octet-stream" }),
        [],
      );
      expect(fromSniff.name).toBe("\u661f\u91ce");

      const archive = await zipEntries({ "card.json": encoded });
      const [fromCharx] = await importCharacterCard(
        new File([archive as unknown as BlobPart], `${label}.charx`, { type: "application/zip" }),
        [],
      );
      expect(fromCharx.name).toBe("\u661f\u91ce");
    }

    // Build GB18030 JSON: prefix + exact GB18030 bytes for "\u6d4b\u8bd5" (B2 E2 CA D4) + suffix
    const prefix = encoder.encode('{"spec":"chara_card_v3","data":{"name":"');
    const gbNameBytes = new Uint8Array([0xb2, 0xe2, 0xca, 0xd4]);
    const suffix = encoder.encode('","description":"GB18030"}}');
    const gbPayload = new Uint8Array(prefix.length + gbNameBytes.length + suffix.length);
    gbPayload.set(prefix, 0);
    gbPayload.set(gbNameBytes, prefix.length);
    gbPayload.set(suffix, prefix.length + gbNameBytes.length);

    const [fromGbJson] = await importCharacterCard(
      new File([gbPayload as unknown as BlobPart], "gb.json", { type: "application/json" }),
      [],
    );
    expect(fromGbJson.name).toBe("\u6d4b\u8bd5");

    const gbArchive = await zipEntries({ "card.json": gbPayload });
    const [fromGbCharx] = await importCharacterCard(
      new File([gbArchive as unknown as BlobPart], "gb.charx", { type: "application/zip" }),
      [],
    );
    expect(fromGbCharx.name).toBe("\u6d4b\u8bd5");
  });

  it("enforces aggregate MAX_CARD_TOTAL_BYTES budget across CHARX declared and fallback assets", async () => {
    const img60 = new Uint8Array(60);
    img60.set(PNG_SIG, 0);
    const declaredEntries = new Map<string, Uint8Array>([
      [
        "card.json",
        encoder.encode(
          JSON.stringify({
            spec: "chara_card_v3",
            data: {
              name: "BudgetChar",
              assets: [
                { type: "icon", name: "main", uri: "embeded://assets/icon/main.png", ext: "png" },
                { type: "emotion", name: "skip1", uri: "embeded://assets/emotion/a.png", ext: "png" },
                { type: "emotion", name: "skip2", uri: "embeded://assets/emotion/b.png", ext: "png" },
              ],
            },
          }),
        ),
      ],
      ["assets/icon/main.png", img60],
      ["assets/emotion/a.png", img60],
      ["assets/emotion/b.png", img60],
    ]);
    const [declared] = await importCharacterCardFromZipEntries(declaredEntries, [], "cap.charx", 100);
    expect(declared.sprites).toHaveLength(1);

    const fallbackEntries = new Map<string, Uint8Array>([
      ["card.json", encoder.encode(JSON.stringify({ spec: "chara_card_v3", data: { name: "FbBudget" } }))],
      ["assets/icon/main.png", img60],
      ["assets/emotion/extra.png", img60],
    ]);
    const [fallback] = await importCharacterCardFromZipEntries(fallbackEntries, [], "fb.charx", 100);
    expect(fallback.sprites).toHaveLength(1);
  });

  it("rejects invalid encodings, corrupt compressed PNG chunks, and exact zero remaining budget", async () => {
    for (const badBytes of [
      new Uint8Array([0xff, 0xfe, 0x00, 0xd8]),
      new Uint8Array([0xfe, 0xff, 0xd8, 0x00]),
      new Uint8Array([0x81, 0x00]),
    ]) {
      expect(looksLikeJsonObjectBytes(badBytes)).toBe(false);
      await expect(
        importCharacterCard(new File([badBytes as unknown as BlobPart], "bad.json"), []),
      ).rejects.toMatchObject({ errorCode: "character_card_invalid_payload" });
    }

    const corruptZtxt = buildPngFromRawChunks([buildZtxtChunk("ccv3", encoder.encode("not-zlib"))]);
    await expect(extractPngTextChunks(corruptZtxt, "corrupt_ztxt.png")).rejects.toMatchObject({
      errorCode: "character_card_invalid_png",
    });

    const sixteenMiB = await deflateZlib(new Uint8Array(16 * 1024 * 1024));
    const exactExhaustionPng = buildPngFromRawChunks([
      buildZtxtChunk("ccv3", sixteenMiB),
      buildZtxtChunk("chara-ext-asset_:1.png", sixteenMiB),
      buildZtxtChunk("chara-ext-asset_:2.png", sixteenMiB),
      buildZtxtChunk("chara-ext-asset_:3.png", sixteenMiB),
      buildZtxtChunk("chara-ext-asset_:4.png", await deflateZlib(new Uint8Array([1, 2, 3]))),
    ]);
    await expect(extractPngTextChunks(exactExhaustionPng, "exact_zero.png")).rejects.toMatchObject({
      errorCode: "character_card_invalid_png",
    });
    expect(PlatformRequestError).toBeDefined();
  });
});
