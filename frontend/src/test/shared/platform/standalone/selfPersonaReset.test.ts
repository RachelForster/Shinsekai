import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  SELF_PERSONA_ID,
  SELF_PERSONA_NAME,
  SELF_PERSONA_SPRITE_PREFIX,
} from "../../../../shared/playerCharacterOptions";
import { sampleConfig } from "../../../../shared/platform/sampleData";
import { createCharactersPreviewPlatform } from "../../../../shared/platform/slices/characterPreviewPlatform";
import type { Character } from "../../../../shared/platform/slices/characterTypes";
import { createBrowserPreviewContext } from "../../../../shared/platform/slices/previewContext";
import { createStandalonePlatform } from "../../../../shared/platform/standalone";
import * as store from "../../../../shared/platform/standalone/storage/indexedDbStore";
import {
  deleteVfsPrefix,
  getVfsBlobAsync,
  listVfsPaths,
  putVfsBlob,
} from "../../../../shared/platform/standalone/storage/vfsBlobRegistry";

vi.mock("../../../../shared/platform/standalone/storage/indexedDbStore", async (importOriginal) => {
  const actual = await importOriginal<typeof store>();
  return { ...actual, idbBatchWrite: vi.fn(actual.idbBatchWrite) };
});

const { clearAllStandaloneStorage } = store;

const FILES = "vfs://characters";

/** A phone app with the persona and Mika, and the given files on the device. */
async function phone(self: Partial<Character>, files: string[], mika: Partial<Character> = {}) {
  await store.setKvConfig("app_config", {
    ...structuredClone(sampleConfig),
    characters: [
      persona(self),
      { ...structuredClone(sampleConfig.characters[0]), id: "mika", name: "Mika", sprite_prefix: "mika", ...mika },
    ],
  });
  for (const path of files) {
    await putVfsBlob(path, new TextEncoder().encode(path));
  }
  const { characters } = createStandalonePlatform({ target: "toy" });
  return {
    characters,
    self: async () => (await characters.list()).find((item) => item.id === SELF_PERSONA_ID)!,
  };
}

function persona(overrides: Partial<Character> = {}): Character {
  return {
    ...structuredClone(sampleConfig.characters[0]),
    id: SELF_PERSONA_ID,
    name: "浅羽",
    is_builtin: true,
    pinned: true,
    undeletable: true,
    sprite_prefix: "me",
    character_setting: "爱喝咖啡",
    sprites: [{ path: "/sprites/me-01.png" }],
    emotion_tags: "1:微笑",
    ...overrides,
  };
}

describe("built-in persona outside the computer bridge", () => {
  beforeEach(async () => {
    await clearAllStandaloneStorage();
  });
  afterEach(async () => {
    await clearAllStandaloneStorage();
  });

  it("keeps a folder the user chose and resets to the preset, following the rename", async () => {
    const ctx = createBrowserPreviewContext();
    const other = ctx.config.characters.find((item) => item.name !== SELF_PERSONA_NAME)!;
    ctx.config.characters = [persona({ sprite_prefix: SELF_PERSONA_SPRITE_PREFIX }), other];
    ctx.setTemplateSession({
      ...structuredClone(ctx.getTemplateSession()!),
      playerCharacter: "浅羽",
      selectedCharacters: ["浅羽", other.name],
    });
    const slice = createCharactersPreviewPlatform(ctx);

    const moved = await slice.save({ ...persona(), sprite_prefix: "me" }, "浅羽");
    expect(moved.sprite_prefix).toBe("me");
    await slice.remember("浅羽", "Likes espresso");

    const { character, filesRemain } = await slice.resetSelfPersona();

    expect(filesRemain).toBe(false);
    expect(character).toMatchObject({
      id: SELF_PERSONA_ID,
      name: SELF_PERSONA_NAME,
      sprite_prefix: SELF_PERSONA_SPRITE_PREFIX,
      character_setting: "",
      sprites: [],
    });
    expect(ctx.config.characters.map((item) => item.name)).toEqual([SELF_PERSONA_NAME, other.name]);
    expect(ctx.config.characters[1]).toEqual(other);
    expect(ctx.getTemplateSession()?.playerCharacter).toBe(SELF_PERSONA_NAME);
    expect(ctx.getTemplateSession()?.selectedCharacters).toEqual([SELF_PERSONA_NAME, other.name]);
    const memories = await slice.listMemories(SELF_PERSONA_NAME);
    expect(memories.agentId).toBe(SELF_PERSONA_ID);
    expect(memories.memories.some((item) => item.memory === "Likes espresso")).toBe(true);
  });

  it("brings the preset back even when the persona is missing", async () => {
    const ctx = createBrowserPreviewContext();
    ctx.config.characters = ctx.config.characters.filter((item) => item.id !== SELF_PERSONA_ID && !item.is_builtin);
    const slice = createCharactersPreviewPlatform(ctx);

    const { character } = await slice.resetSelfPersona();

    expect(character.id).toBe(SELF_PERSONA_ID);
    expect(ctx.config.characters[0]).toEqual(character);
  });

  it("keeps the reset after the phone app starts again", async () => {
    const first = createStandalonePlatform({ target: "toy" });
    await first.characters.save(persona({ name: SELF_PERSONA_NAME }), SELF_PERSONA_NAME);
    await first.characters.save(persona(), SELF_PERSONA_NAME);

    await first.characters.resetSelfPersona();

    const second = createStandalonePlatform({ target: "toy" });
    const self = (await second.characters.list()).find((item) => item.id === SELF_PERSONA_ID);
    expect(self).toMatchObject({ name: SELF_PERSONA_NAME, character_setting: "", sprites: [] });
    expect((await second.characters.list()).some((item) => item.name === "浅羽")).toBe(false);
  });

  describe("files on the device", () => {
    afterEach(async () => {
      await deleteVfsPrefix(FILES);
    });

    it("moves them with the folder, and what is on screen keeps its address", async () => {
      const { characters, self } = await phone(
        {
          sprites: [{ mouth_sync: `${FILES}/me/mouth/m.json`, path: `${FILES}/me/sprites/a.png` }],
          refer_audio_path: `${FILES}/me/models/r.wav`,
        },
        [
          `${FILES}/me/sprites/a.png`,
          `${FILES}/me/models/r.wav`,
          `${FILES}/me/mouth/m.json`,
          `${FILES}/me/mouth/open.png`,
          `${FILES}/mika/sprites/a.png`,
        ],
        { sprites: [{ path: `${FILES}/mika/sprites/a.png` }] },
      );

      const saved = await characters.save({ ...(await self()), sprite_prefix: "you" }, "浅羽");

      expect(saved.sprites[0]).toMatchObject({
        mouth_sync: `${FILES}/you/mouth/m.json`,
        path: `${FILES}/you/sprites/a.png`,
      });
      expect(saved.refer_audio_path).toBe(`${FILES}/you/models/r.wav`);
      expect(await self()).toEqual(saved);
      expect(listVfsPaths(`${FILES}/me`)).toEqual([]);
      expect(listVfsPaths(`${FILES}/you`)).toHaveLength(4);
      expect(listVfsPaths(`${FILES}/mika`)).toHaveLength(1);
      const blob = await getVfsBlobAsync(`${FILES}/you/sprites/a.png`);
      expect(blob?.size).toBe(`${FILES}/me/sprites/a.png`.length);
      const records = await store.idbGetAll<store.VfsBlobRecord>("vfs_blobs");
      expect(records.some((item) => item.path.startsWith(`${FILES}/me/`))).toBe(false);
      const stored = await store.getKvConfig<{ characters: Character[] }>("app_config");
      expect(stored?.characters[0].sprites[0].path).toBe(`${FILES}/you/sprites/a.png`);
    });

    it("keeps folder and files when the device has no room for the move", async () => {
      const path = `${FILES}/me/sprites/a.png`;
      const { characters, self } = await phone({ sprites: [{ path }] }, [path]);
      const before = await self();
      vi.mocked(store.idbBatchWrite).mockResolvedValueOnce(false);

      await expect(characters.save({ ...before, sprite_prefix: "you" }, "浅羽")).rejects.toThrow();

      expect(await self()).toMatchObject({ sprite_prefix: "me", sprites: [{ path }] });
      expect(listVfsPaths(FILES)).toEqual([path]);
    });

    it("refuses a folder where another character keeps its files", async () => {
      const mine = `${FILES}/me/sprites/a.png`;
      const theirs = `${FILES}/old_mika/sprites/a.png`;
      const { characters, self } = await phone({ sprites: [{ path: mine }] }, [mine, theirs], {
        sprites: [{ path: theirs }],
      });
      const before = await self();
      for (const folder of ["old_mika", "mika"]) {
        await expect(characters.save({ ...before, sprite_prefix: folder }, "浅羽")).rejects.toThrow(folder);
      }
      expect(await self()).toEqual(before);
      expect(listVfsPaths(FILES)).toEqual([mine, theirs]);
    });

    it("deletes them on reset, but nothing another character uses", async () => {
      const shared = `${FILES}/me/speech/shared.wav`;
      const { characters } = await phone(
        { sprites: [{ path: `${FILES}/me/sprites/a.png` }, { path: `${FILES}/earlier/sprites/b.png` }] },
        [
          `${FILES}/me/sprites/a.png`,
          `${FILES}/me/sprites/no-longer-listed.png`,
          `${FILES}/earlier/sprites/b.png`,
          shared,
        ],
        { refer_audio_path: shared },
      );

      const { character, filesRemain } = await characters.resetSelfPersona();

      expect(filesRemain).toBe(false);
      expect(character.sprite_prefix).toBe(SELF_PERSONA_SPRITE_PREFIX);
      expect(listVfsPaths(FILES)).toEqual([shared]);
      const records = await store.idbGetAll<store.VfsBlobRecord>("vfs_blobs");
      expect(records.map((item) => item.path)).toEqual([shared]);
    });
  });
});
