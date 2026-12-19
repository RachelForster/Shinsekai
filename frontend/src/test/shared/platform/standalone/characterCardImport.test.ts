import { beforeEach, describe, expect, it } from "vitest";

import { previewMemoryImport } from "../../../../shared/platform/slices/previewContext";
import {
  extractLorebookFromPayload,
  formatLorebookEntry,
  isLorebookPayload,
} from "../../../../shared/platform/slices/lorebookParser";
import { PlatformRequestError } from "../../../../shared/platform/errors";
import { importCharPackage } from "../../../../shared/platform/standalone/packages/charPackageCodec";
import { importCharacterCard } from "../../../../shared/platform/standalone/packages/characterCardImport";
import { zipEntries } from "../../../../shared/platform/standalone/packages/zipCodec";
import { clearAllStandaloneStorage } from "../../../../shared/platform/standalone/storage/indexedDbStore";
import { getVfsBlob, resetVfsRegistryForTests } from "../../../../shared/platform/standalone/storage/vfsBlobRegistry";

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

function buildPng(textChunks: Array<{ type: "tEXt" | "iTXt"; keyword: string; value: string }>): Uint8Array {
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, 1, false);
  dv.setUint32(4, 1, false);
  ihdr[8] = 8;
  ihdr[9] = 2;

  const encodedChunks = textChunks.map((chunk) => {
    if (chunk.type === "tEXt") {
      const kw = encoder.encode(chunk.keyword);
      const val = encoder.encode(chunk.value);
      const payload = new Uint8Array(kw.length + 1 + val.length);
      payload.set(kw, 0);
      payload[kw.length] = 0;
      payload.set(val, kw.length + 1);
      return pngChunk("tEXt", payload);
    }
    const kw = encoder.encode(chunk.keyword);
    const val = encoder.encode(chunk.value);
    const payload = new Uint8Array(kw.length + 5 + val.length);
    payload.set(kw, 0);
    payload[kw.length] = 0;
    payload[kw.length + 1] = 0;
    payload[kw.length + 2] = 0;
    payload[kw.length + 3] = 0;
    payload[kw.length + 4] = 0;
    payload.set(val, kw.length + 5);
    return pngChunk("iTXt", payload);
  });

  const parts = [PNG_SIG, pngChunk("IHDR", ihdr), ...encodedChunks, pngChunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function encodeB64Json(obj: unknown): string {
  const bytes = encoder.encode(JSON.stringify(obj));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

describe("standalone characterCardImport and lorebookParser", () => {
  beforeEach(async () => {
    resetVfsRegistryForTests();
    await clearAllStandaloneStorage();
  });

  it("imports PNG Character Card preferring ccv3 over chara and stores sprite VFS blob", async () => {
    const v2 = { spec: "chara_card_v2", data: { name: "Legacy V2" } };
    const v3 = {
      spec: "chara_card_v3",
      spec_version: "3.0",
      data: {
        name: "Seraphina",
        description: "{{char}} guards the ancient library.",
        personality: "Warm librarian.",
        character_book: {
          name: "Eldoria",
          entries: [{ key: ["Spire"], content: "Crystal spires.", disable: false }],
        },
      },
    };
    const pngBytes = buildPng([
      { type: "tEXt", keyword: "chara", value: encodeB64Json(v2) },
      { type: "iTXt", keyword: "ccv3", value: encodeB64Json(v3) },
    ]);
    const file = new File([pngBytes as unknown as BlobPart], "Seraphina.png", { type: "image/png" });
    const imported = await importCharPackage(file, []);

    expect(imported).toHaveLength(1);
    const char = imported[0];
    expect(char.name).toBe("Seraphina");
    expect(char.import_meta?.sourceFormat).toBe("character_card_v3");
    expect(char.import_meta?.spriteCount).toBe(1);
    expect(char.import_meta?.lorebook?.entryCount).toBe(1);
    expect(char.character_setting).toContain("Seraphina guards the ancient library.");
    expect(char.sprites).toHaveLength(1);
    expect(getVfsBlob(char.sprites[0].path)).toBeDefined();
  });

  it("imports .charx card via importCharPackage with multiple expression sprites", async () => {
    const tinyPng = buildPng([]);
    const cardJson = {
      spec: "chara_card_v3",
      data: {
        name: "Alice",
        personality: "Curious dreamer",
        assets: [
          { type: "icon", name: "main", uri: "embeded://assets/icon/main.png", ext: "png" },
          { type: "emotion", name: "smile", uri: "embedded://assets/emotion/smile.png", ext: "png" },
          { type: "emotion", name: "remote", uri: "https://example.com/blocked.png", ext: "png" },
        ],
      },
    };
    const archive = await zipEntries({
      "card.json": encoder.encode(JSON.stringify(cardJson)),
      "assets/icon/main.png": tinyPng,
      "assets/emotion/smile.png": tinyPng,
    });
    const file = new File([archive as unknown as BlobPart], "alice.charx", { type: "application/zip" });
    const imported = await importCharPackage(file, []);

    expect(imported).toHaveLength(1);
    expect(imported[0].import_meta?.sourceFormat).toBe("character_card_charx");
    expect(imported[0].sprites).toHaveLength(2);
    expect(imported[0].emotion_tags).toContain("smile");
  });

  it("throws localized PlatformRequestError codes for invalid cards", async () => {
    const plainPng = buildPng([]);
    await expect(
      importCharacterCard(new File([plainPng as unknown as BlobPart], "plain.png", { type: "image/png" }), []),
    ).rejects.toMatchObject({ errorCode: "character_card_missing_metadata" });

    await expect(
      importCharPackage(
        new File([encoder.encode("hello") as unknown as BlobPart], "notes.txt", { type: "text/plain" }),
        [],
      ),
    ).rejects.toMatchObject({ errorCode: "character_card_unsupported_format" });
  });

  it("parses SillyTavern World Info and previews zero LLM extraction tokens", async () => {
    const worldInfo = {
      name: "Eldoria",
      entries: {
        "0": {
          key: ["Spire", "Crystal"],
          keysecondary: ["tower"],
          comment: "The Spire",
          content: "{{char}} knows it.",
          disable: false,
        },
        "1": { key: ["Disabled"], content: "Skipped", disable: true },
      },
    };
    expect(isLorebookPayload(worldInfo)).toBe(true);
    const book = extractLorebookFromPayload(worldInfo, "Eldoria");
    expect(book?.entries).toHaveLength(1);
    expect(formatLorebookEntry(book!.entries[0], "Seraphina")).toBe(
      "[The Spire] (Spire, Crystal, tower)\nSeraphina knows it.",
    );

    const jsonFile = new File([JSON.stringify(worldInfo)], "Eldoria.json", { type: "application/json" });
    const preview = await previewMemoryImport([jsonFile]);
    expect(preview.chunkCount).toBe(0);
    expect(preview.estimatedTotalTokens).toBe(0);
    expect(preview.dialogueLineCount).toBe(1);
    expect(preview.files[0].kind).toBe("lorebook");

    const emptyFile = new File(
      [JSON.stringify({ entries: { "0": { key: ["x"], content: "no", disable: true } } })],
      "empty.json",
    );
    await expect(previewMemoryImport([emptyFile])).rejects.toBeInstanceOf(PlatformRequestError);
  });

  it("imports raw JSON v1/v2 cards, fallback assets/ CHARX, name conflicts, and PNG __asset links", async () => {
    const tinyPng = buildPng([]);
    const b64Png = (() => {
      let bin = "";
      for (const b of tinyPng) bin += String.fromCharCode(b);
      return btoa(bin);
    })();
    const jsonCard = {
      name: "Mika",
      nickname: "Mimi",
      char_persona: "A".repeat(220),
      scenario: "Library hall",
      system_prompt: "Act as {{char}}.",
      example_dialogue: "<char>: Hello",
      char_greeting: "Welcome to <bot>'s desk.",
      alternate_greetings: ["Hi!", "Evening!"],
      post_history_instructions: "Stay warm.",
      assets: [{ type: "icon", name: "main", uri: `data:image/png;base64,${b64Png}`, ext: "png" }],
    };
    const jsonFile = new File([JSON.stringify(jsonCard)], "mika.json", { type: "application/json" });
    const [importedJson] = await importCharPackage(jsonFile, [
      {
        avatar_type: "static",
        avatars: {},
        character_setting: "",
        color: "#000",
        emotion_tags: "",
        name: "Mika",
        pronunciation_map: {},
        speech_speed: 1,
        speech_volume: 1,
        sprite_prefix: "mika",
        sprite_scale: 1,
        sprites: [],
      },
    ]);
    expect(importedJson.name).toBe("Mika（1）");
    expect(importedJson.sprite_prefix).toBe("mika1");
    expect(importedJson.character_brief?.endsWith("...")).toBe(true);
    expect(importedJson.character_setting).toContain("## Alternate Greetings");
    expect(importedJson.sprites).toHaveLength(1);

    const pngWithAsset = buildPng([
      {
        type: "tEXt",
        keyword: "ccv3",
        value: encodeB64Json({
          spec: "chara_card_v3",
          data: {
            name: "ExtAssetChar",
            assets: [
              { type: "emotion", name: "wink", uri: "__asset:wink.png", ext: "png" },
              { type: "emotion", name: "inlined", uri: `data:image/png;base64,${b64Png}`, ext: "png" },
              { type: "emotion", name: "remote", uri: "https://example.invalid/r.png", ext: "png" },
            ],
          },
        }),
      },
      { type: "tEXt", keyword: "chara-ext-asset_:wink.png", value: b64Png },
    ]);
    const [importedPng] = await importCharacterCard(
      new File([pngWithAsset as unknown as BlobPart], "ext.png", { type: "image/png" }),
      [],
    );
    expect(importedPng.sprites).toHaveLength(3);

    const fallbackCharx = await zipEntries({
      "card.json": encoder.encode(JSON.stringify({ spec: "chara_card_v3", data: { name: "FallbackCharx" } })),
      "assets/icon/main.png": tinyPng,
      "assets/emotion/joy.png": tinyPng,
    });
    const [importedFallback] = await importCharacterCard(
      new File([fallbackCharx as unknown as BlobPart], "fallback.charx", { type: "application/zip" }),
      [],
    );
    expect(importedFallback.sprites).toHaveLength(2);
    expect(importedFallback.emotion_tags).toContain("joy");
  });

  it("handles lorebook_v3 arrays, title-only entries, and PNG/CHARX/JSON error cases", async () => {
    const v3Book = {
      spec: "lorebook_v3",
      data: {
        name: "V3Book",
        entries: [
          { keys: [], secondary_keys: [], name: "TitleOnly", content: "Pure title entry.", enabled: true },
          { keys: ["k"], content: "Plain content.", enabled: true, comment: "k" },
        ],
      },
    };
    const parsedV3 = extractLorebookFromPayload(v3Book);
    expect(parsedV3?.name).toBe("V3Book");
    expect(formatLorebookEntry(parsedV3!.entries[0])).toBe("[TitleOnly]\nPure title entry.");

    await expect(
      importCharacterCard(new File([encoder.encode("not png") as unknown as BlobPart], "bad.png"), []),
    ).rejects.toMatchObject({ errorCode: "character_card_invalid_png" });

    await expect(
      importCharacterCard(new File([encoder.encode("not zip") as unknown as BlobPart], "bad.charx"), []),
    ).rejects.toMatchObject({ errorCode: "character_card_charx_invalid" });

    await expect(
      importCharacterCard(new File([encoder.encode("{bad json") as unknown as BlobPart], "bad.json"), []),
    ).rejects.toMatchObject({ errorCode: "character_card_invalid_payload" });

    await expect(
      importCharacterCard(
        new File([encoder.encode(JSON.stringify({ name: "Book", entries: [] })) as unknown as BlobPart], "book.json"),
        [],
      ),
    ).rejects.toMatchObject({ errorCode: "character_card_invalid_payload" });

    const noCardCharx = await zipEntries({ "readme.txt": encoder.encode("hi") });
    await expect(
      importCharacterCard(new File([noCardCharx as unknown as BlobPart], "empty.charx"), []),
    ).rejects.toMatchObject({ errorCode: "character_card_charx_missing_card" });

    const truncatedPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
    await expect(
      importCharacterCard(new File([truncatedPng as unknown as BlobPart], "trunc.png"), []),
    ).rejects.toMatchObject({ errorCode: "character_card_invalid_png" });

    const badTextPng = buildPng([{ type: "tEXt", keyword: "ccv3", value: "{bad" }]);
    await expect(
      importCharacterCard(new File([badTextPng as unknown as BlobPart], "badtext.png"), []),
    ).rejects.toMatchObject({ errorCode: "character_card_invalid_payload" });
  });
});
