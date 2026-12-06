import { beforeEach, describe, expect, it } from "vitest";

import type { Character } from "../../../../shared/platform/slices/characterTypes";
import { exportCharPackage, importCharPackage } from "../../../../shared/platform/standalone/packages/charPackageCodec";
import { readBlobBytes, textEncoder } from "../../../../shared/platform/standalone/packages/charPackageAssets";
import { parseYaml, stringifyCharacterYaml } from "../../../../shared/platform/standalone/packages/characterYamlCodec";
import { zipEntries } from "../../../../shared/platform/standalone/packages/zipCodec";
import { clearAllStandaloneStorage } from "../../../../shared/platform/standalone/storage/indexedDbStore";
import {
  getVfsBlob,
  putVfsBlob,
  resetVfsRegistryForTests,
  resolveVfsUrl,
} from "../../../../shared/platform/standalone/storage/vfsBlobRegistry";

describe("charPackageCodec", () => {
  beforeEach(async () => {
    resetVfsRegistryForTests();
    await clearAllStandaloneStorage();
  });

  it("round-trips a .char archive with sprites, mouth-sync manifests, refer_audio and conflict handling", async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const wavBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 24, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);

    const spritePath = "vfs://characters/hoshina/sprites/smile.png";
    const referPath = "vfs://characters/hoshina/models/ref.wav";
    const mouthManifestPath = "vfs://characters/hoshina/mouth-sync/smile/manifest.json";

    await putVfsBlob(spritePath, pngBytes, { mimeType: "image/png" });
    await putVfsBlob("vfs://characters/hoshina/mouth-sync/smile/closed.png", pngBytes, { mimeType: "image/png" });
    await putVfsBlob("vfs://characters/hoshina/mouth-sync/smile/half.png", pngBytes, { mimeType: "image/png" });
    await putVfsBlob("vfs://characters/hoshina/mouth-sync/smile/open.png", pngBytes, { mimeType: "image/png" });
    await putVfsBlob(
      mouthManifestPath,
      new TextEncoder().encode(
        JSON.stringify({
          version: 1,
          width: 128,
          height: 128,
          fps: 24,
          duration: 1,
          patchBox: [0, 0, 32, 32],
          mouths: { closed: "closed.png", half: "half.png", open: "open.png" },
          track: [],
          correction: { offsetX: 0, offsetY: 0, scale: 1, rotation: 0, gain: 1 },
        }),
      ),
      { mimeType: "application/json" },
    );
    const voiceRefPath = "vfs://characters/hoshina/speech/voice_refs/happy.wav";
    await putVfsBlob(referPath, wavBytes, { mimeType: "audio/wav" });
    await putVfsBlob(voiceRefPath, wavBytes, { mimeType: "audio/wav" });

    const original: Character & Record<string, unknown> = {
      id: "local-secret-id",
      name: "星奈",
      color: "#7dd3fc",
      sprite_prefix: "hoshina",
      portrait_sprite_index: 0,
      custom_extension_note: "keep-across-roundtrip",
      custom_extension_rank: 7,
      sprites: [{ path: spritePath, group: "常服", mouth_sync: mouthManifestPath }],
      sprite_groups: ["常服"],
      default_sprite_group: "常服",
      fallback_to_default_group: true,
      sprite_scale: 1,
      emotion_tags: "立绘 1：微笑\n",
      avatar_type: "static",
      avatars: {},
      character_brief: "测试向导",
      character_setting: "第一行设定\n第二行说话习惯",
      relation_graph: { nodes: [{ key: "星奈" }], edges: [] },
      refer_audio_path: referPath,
      prompt_text: "你好呀",
      prompt_lang: "zh",
      voice_references: [
        {
          id: "vr_happy",
          path: voiceRefPath,
          emotion: "欢快",
          trigger_tag: "happy",
          text: "今天天气真好！",
          lang: "zh",
          duration_seconds: 4.5,
          detected_emotion: "happy",
        },
      ],
      speech_speed: 1,
      speech_volume: 1,
      pronunciation_map: {},
    };

    const { filename, blob } = await exportCharPackage(original, { triggerDownload: false });
    expect(filename).toBe("星奈.char");
    expect(blob.size).toBeGreaterThan(100);

    // Clear registry before re-importing into clean runtime colliding with existing "星奈"
    resetVfsRegistryForTests();
    const imported = await importCharPackage(blob, [original]);
    expect(imported).toHaveLength(1);

    const dup = imported[0];
    expect(dup.id).toBeUndefined();
    expect(dup.portrait_sprite_index).toBe(0);
    expect((dup as unknown as Record<string, unknown>).custom_extension_note).toBe("keep-across-roundtrip");
    expect((dup as unknown as Record<string, unknown>).custom_extension_rank).toBe(7);
    expect(dup.name).toBe("星奈（1）");
    expect(dup.sprite_prefix).toBe("hoshina1");
    expect(dup.character_setting).toContain("第一行设定");
    expect(dup.character_setting).toContain("第二行说话习惯");
    expect(dup.refer_audio_path).toMatch(/^vfs:\/\/characters\/hoshina1\/models\/ref\.wav$/);
    expect(getVfsBlob(dup.refer_audio_path!)).toBeDefined();
    expect(dup.voice_references).toEqual([
      expect.objectContaining({
        id: "vr_happy",
        path: "vfs://characters/hoshina1/speech/voice_refs/happy.wav",
        emotion: "欢快",
        trigger_tag: "happy",
        text: "今天天气真好！",
        lang: "zh",
        duration_seconds: 4.5,
        detected_emotion: "happy",
      }),
    ]);
    expect(getVfsBlob(dup.voice_references![0].path)).toBeDefined();

    // Verify import -> export -> import round-trip preserves non-reserved extension scalars
    const reExported = await exportCharPackage(dup, { triggerDownload: false });
    const reImported = await importCharPackage(reExported.blob, []);
    expect(reImported).toHaveLength(1);
    expect(reImported[0].id).toBeUndefined();
    expect((reImported[0] as unknown as Record<string, unknown>).custom_extension_note).toBe("keep-across-roundtrip");
    expect((reImported[0] as unknown as Record<string, unknown>).custom_extension_rank).toBe(7);

    const importedSprite = dup.sprites[0];
    expect(resolveVfsUrl(importedSprite.path)).toMatch(/^blob:/);
    expect(importedSprite.mouth_sync).toMatch(/^vfs:\/\/characters\/hoshina1\/mouth-sync\//);

    const hydratedManifestBlob = getVfsBlob(importedSprite.mouth_sync!);
    expect(hydratedManifestBlob).toBeDefined();
    const manifestJsonText = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(reader.error ?? new Error("read failed"));
      reader.readAsText(hydratedManifestBlob!);
    });
    const hydratedManifest = JSON.parse(manifestJsonText);
    expect(hydratedManifest.mouths.closed).toMatch(/^blob:/);
    expect(hydratedManifest.mouths.half).toMatch(/^blob:/);
    expect(hydratedManifest.mouths.open).toMatch(/^blob:/);
  });

  it("normalizes empty/duplicate IDs and reserved/duplicate trigger tags on .char import", async () => {
    const wavBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 24, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);
    await putVfsBlob("vfs://characters/iris/speech/voice_refs/a.wav", wavBytes, { mimeType: "audio/wav" });
    await putVfsBlob("vfs://characters/iris/speech/voice_refs/b.wav", wavBytes, { mimeType: "audio/wav" });
    await putVfsBlob("vfs://characters/iris/speech/voice_refs/c.wav", wavBytes, { mimeType: "audio/wav" });

    const charWithDuplicates: Character = {
      avatar_type: "static",
      avatars: {},
      character_setting: "",
      color: "#7dd3fc",
      emotion_tags: "",
      name: "Iris",
      pronunciation_map: {},
      speech_speed: 1,
      speech_volume: 1,
      sprite_prefix: "iris",
      sprite_scale: 1,
      sprites: [],
      voice_references: [
        {
          id: "",
          path: "vfs://characters/iris/speech/voice_refs/a.wav",
          emotion: "default",
          trigger_tag: "default",
          text: "A",
          lang: "en",
        },
        {
          id: "same_id",
          path: "vfs://characters/iris/speech/voice_refs/b.wav",
          emotion: "happy",
          trigger_tag: "happy",
          text: "B",
          lang: "en",
        },
        {
          id: "same_id",
          path: "vfs://characters/iris/speech/voice_refs/c.wav",
          emotion: "happy",
          trigger_tag: "happy",
          text: "C",
          lang: "en",
        },
      ],
    };

    const { blob } = await exportCharPackage(charWithDuplicates, { triggerDownload: false });
    resetVfsRegistryForTests();
    const [imported] = await importCharPackage(blob, []);
    const refs = imported.voice_references ?? [];
    expect(refs).toHaveLength(3);
    expect(new Set(refs.map((r) => r.id)).size).toBe(3);
    expect(refs.every((r) => Boolean(r.id.trim()))).toBe(true);
    expect(refs.map((r) => r.trigger_tag)).toEqual(["tone_default", "happy", "happy_2"]);
  });

  it("preserves same-basename sprites, voices, and transitions across subdirectories without VFS collision", async () => {
    const casualPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 1, 1, 1]);
    const formalPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 2, 2, 2, 2]);
    const casualWav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 10, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);
    const formalWav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 20, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);
    const clipBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 9, 9]);
    const legacyPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 3, 3, 3, 3]);

    const yamlDoc = stringifyCharacterYaml([
      {
        name: "SubChar",
        color: "#7dd3fc",
        sprite_prefix: "sub",
        sprites: [
          { path: "casual/smile.png", voice_path: "casual/greet.wav", voice_type: "fallback" },
          { path: "formal/smile.png", voice_path: "formal/greet.wav", voice_type: "fallback" },
        ],
        sprite_transitions: [
          {
            from_path: "casual/smile.png",
            to_path: "formal/smile.png",
            path: "transitions/casual_to_formal.webm",
            from_fingerprint: "a".repeat(64),
            to_fingerprint: "b".repeat(64),
            frame_count: 5,
          },
        ],
      },
      {
        name: "LegacyChar",
        color: "#a5b4fc",
        sprite_prefix: "legacy",
        sprites: [{ path: "C:/old-host/only.png" }],
        sprite_transitions: [
          {
            from_path: "C:/old-host/only.png",
            to_path: "C:/old-host/only.png",
            path: "transitions/self.webm",
            from_fingerprint: "c".repeat(64),
            to_fingerprint: "c".repeat(64),
          },
        ],
      },
    ]);

    const archiveBytes = await zipEntries({
      "character.yaml": textEncoder.encode(yamlDoc),
      "sprites/sub/casual/smile.png": casualPng,
      "sprites/sub/formal/smile.png": formalPng,
      "speech/sub/casual/greet.wav": casualWav,
      "speech/sub/formal/greet.wav": formalWav,
      "sprites/sub/transitions/casual_to_formal.webm": clipBytes,
      "sprites/legacy/only.png": legacyPng,
      "sprites/legacy/transitions/self.webm": clipBytes,
    });

    const [subChar, legacyChar] = await importCharPackage(archiveBytes, []);
    expect(subChar.sprites.map((s) => s.path)).toEqual([
      "vfs://characters/sub/sprites/casual/smile.png",
      "vfs://characters/sub/sprites/formal/smile.png",
    ]);
    expect(subChar.sprites.map((s) => s.voice_path)).toEqual([
      "vfs://characters/sub/speech/casual/greet.wav",
      "vfs://characters/sub/speech/formal/greet.wav",
    ]);
    expect(subChar.sprite_transitions?.[0].from_path).toBe("vfs://characters/sub/sprites/casual/smile.png");
    expect(subChar.sprite_transitions?.[0].to_path).toBe("vfs://characters/sub/sprites/formal/smile.png");

    expect(await readBlobBytes(getVfsBlob(subChar.sprites[0].path)!)).toEqual(casualPng);
    expect(await readBlobBytes(getVfsBlob(subChar.sprites[1].path)!)).toEqual(formalPng);
    expect(await readBlobBytes(getVfsBlob(subChar.sprites[0].voice_path!)!)).toEqual(casualWav);
    expect(await readBlobBytes(getVfsBlob(subChar.sprites[1].voice_path!)!)).toEqual(formalWav);

    expect(legacyChar.sprites[0].path).toBe("vfs://characters/legacy/sprites/only.png");
    expect(legacyChar.sprite_transitions?.[0].from_path).toBe("vfs://characters/legacy/sprites/only.png");

    const reExported = await exportCharPackage(subChar, { triggerDownload: false });
    resetVfsRegistryForTests();
    const [reImported] = await importCharPackage(reExported.blob, []);
    expect(reImported.sprites.map((s) => s.path)).toEqual([
      "vfs://characters/sub/sprites/casual/smile.png",
      "vfs://characters/sub/sprites/formal/smile.png",
    ]);
    expect(reImported.sprites.map((s) => s.voice_path)).toEqual([
      "vfs://characters/sub/speech/casual/greet.wav",
      "vfs://characters/sub/speech/formal/greet.wav",
    ]);
    expect(reImported.sprite_transitions?.[0].from_path).toBe("vfs://characters/sub/sprites/casual/smile.png");
    expect(reImported.sprite_transitions?.[0].to_path).toBe("vfs://characters/sub/sprites/formal/smile.png");
    expect(await readBlobBytes(getVfsBlob(reImported.sprites[0].path)!)).toEqual(casualPng);
    expect(await readBlobBytes(getVfsBlob(reImported.sprites[1].path)!)).toEqual(formalPng);
  });

  it("parses PyYAML multi-line plain, single-quoted, and double-quoted scalars without truncating sibling keys", () => {
    const pyYamlDoc = [
      "- name: Hoshina",
      "  character_brief: Guide of the Shinsekai Observatory—warm, observant, and eager to",
      "    listen to every traveler's story.",
      "  character_setting: 'Name: Hoshina #keep-hash",
      "",
      "    Role: Attendant guide welcoming traveler''s arrivals",
      "    across the glass dome terrace.'",
      "  bg_tags: 'Scene 1: Observatory dome overlooking a luminous",
      "    starry sky and astrolabe terrace",
      "",
      "    '",
      '  double_wrapped: "hello \\',
      "    world\\n\\",
      "    next \\\\",
      "",
      '    para"',
      "  portrait_crop:",
      "    x: 0.5",
      "    y: 0.27",
      "    zoom: 1.65",
      '  refer_audio_path: "trailing\\\\"',
      "  prompt_lang: zh",
      "",
    ].join("\n");

    const parsed = parseYaml(pyYamlDoc) as Array<Record<string, unknown>>;
    expect(parsed).toHaveLength(1);
    const entry = parsed[0];
    expect(entry.name).toBe("Hoshina");
    expect(entry.character_brief).toBe(
      "Guide of the Shinsekai Observatory—warm, observant, and eager to listen to every traveler's story.",
    );
    expect(entry.character_setting).toBe(
      "Name: Hoshina #keep-hash\nRole: Attendant guide welcoming traveler's arrivals across the glass dome terrace.",
    );
    expect(entry.bg_tags).toBe("Scene 1: Observatory dome overlooking a luminous starry sky and astrolabe terrace\n");
    expect(entry.double_wrapped).toBe("hello world\nnext \\\npara");
    expect(entry.portrait_crop).toEqual({ x: 0.5, y: 0.27, zoom: 1.65 });
    expect(entry.refer_audio_path).toBe("trailing\\");
    expect(entry.prompt_lang).toBe("zh");
  });
});
