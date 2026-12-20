import { afterEach, beforeEach, describe, expect, it } from "vitest";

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
import { clearAllStandaloneStorage } from "../../../../shared/platform/standalone/storage/indexedDbStore";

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
});
