import { beforeEach, describe, expect, it, vi } from "vitest";

import { PlatformRequestError } from "../../../../shared/platform/errors";
import type { Character } from "../../../../shared/platform/slices/characterTypes";
import { createStandaloneCharacterVoiceReferences } from "../../../../shared/platform/standalone/characterVoiceReferences";
import { clearAllStandaloneStorage } from "../../../../shared/platform/standalone/storage/indexedDbStore";
import {
  getVfsBlob,
  putVfsBlob,
  resetVfsRegistryForTests,
} from "../../../../shared/platform/standalone/storage/vfsBlobRegistry";

describe("createStandaloneCharacterVoiceReferences", () => {
  beforeEach(async () => {
    resetVfsRegistryForTests();
    await clearAllStandaloneStorage();
  });

  it("cleans unreferenced VFS blobs on delete while preserving still-referenced blobs and rejects smartPick", async () => {
    const ownedPath = "vfs://characters/mika/speech/voice_refs/owned.wav";
    const sharedPath = "vfs://characters/mika/speech/voice_refs/shared.wav";
    const bytes = new Uint8Array([0x52, 0x49, 0x46, 0x46]);
    await putVfsBlob(ownedPath, bytes, { mimeType: "audio/wav", persist: false });
    await putVfsBlob(sharedPath, bytes, { mimeType: "audio/wav", persist: false });

    const characters: Character[] = [
      {
        avatar_type: "static",
        avatars: {},
        character_setting: "",
        color: "#66ccff",
        emotion_tags: "",
        name: "Mika",
        pronunciation_map: {},
        speech_speed: 1,
        speech_volume: 1,
        sprite_prefix: "mika",
        sprite_scale: 1,
        sprites: [],
        voice_references: [
          { id: "v1", path: ownedPath, emotion: "happy", trigger_tag: "happy", text: "", lang: "en" },
          { id: "v2", path: sharedPath, emotion: "sad", trigger_tag: "sad", text: "", lang: "en" },
        ],
      },
      {
        avatar_type: "static",
        avatars: {},
        character_setting: "",
        color: "#ff99cc",
        emotion_tags: "",
        name: "Rei",
        pronunciation_map: {},
        refer_audio_path: sharedPath,
        speech_speed: 1,
        speech_volume: 1,
        sprite_prefix: "rei",
        sprite_scale: 1,
        sprites: [],
        voice_references: [],
      },
    ];

    const persistAppConfig = vi.fn().mockResolvedValue(undefined);
    const platform = createStandaloneCharacterVoiceReferences({
      baseCharacters: {
        annotateVoiceReferences: vi.fn(),
        deleteVoiceReferences: vi.fn(async ({ ids, name }) => {
          const target = characters.find((c) => c.name === name)!;
          target.voice_references = (target.voice_references ?? []).filter((r) => !ids.includes(r.id));
          return structuredClone(target);
        }),
        smartPickVoiceReferences: vi.fn(),
        updateVoiceReferences: vi.fn(),
        uploadVoiceReferences: vi.fn(),
      },
      ensureInitialized: vi.fn().mockResolvedValue(undefined),
      getCharacters: () => characters,
      persistAppConfig,
      relocatePathsList: vi.fn(async (p) => p),
      sanitizeVfsFileName: (raw) => raw,
      tr: (key) => key,
    });

    await platform.deleteVoiceReferences({ ids: ["v1", "v2"], name: "Mika" });
    expect(persistAppConfig).toHaveBeenCalledTimes(1);
    expect(getVfsBlob(ownedPath)).toBeUndefined();
    expect(getVfsBlob(sharedPath)).toBeDefined();

    await expect(
      platform.smartPickVoiceReferences({ folderPath: "D:/voice", maxCount: 4, name: "Mika" }),
    ).rejects.toThrow(PlatformRequestError);
    expect(persistAppConfig).toHaveBeenCalledTimes(1);
  });
});
