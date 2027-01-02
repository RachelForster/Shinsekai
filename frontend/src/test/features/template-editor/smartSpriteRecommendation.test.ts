import { describe, expect, it } from "vitest";

import {
  findHighSpriteCountCharacters,
  getCharacterActiveSpriteCount,
  SMART_SPRITE_RECOMMENDATION_THRESHOLD,
} from "../../../features/template-editor/smartSpriteRecommendation";
import { SELF_PERSONA_ID, SELF_PERSONA_NAME } from "../../../shared/playerCharacterOptions";
import type { Character, Sprite } from "../../../shared/platform/types";

function makeSprites(count: number): Sprite[] {
  return Array.from({ length: count }, (_, index) => ({ path: `sprite_${index + 1}.png` }));
}

function makeCharacter(name: string, spriteCount: number, overrides: Partial<Character> = {}): Character {
  return {
    avatar_type: "static",
    avatars: {},
    character_brief: "Brief",
    character_setting: "Setting",
    color: "#66ccff",
    emotion_tags: "",
    name,
    pronunciation_map: {},
    speech_speed: 1,
    speech_volume: 1,
    sprite_prefix: name.toLowerCase(),
    sprite_scale: 1,
    sprites: makeSprites(spriteCount),
    ...overrides,
  };
}

describe("smartSpriteRecommendation helpers", () => {
  it("counts active sprites from static or non-static avatar banks", () => {
    expect(getCharacterActiveSpriteCount(makeCharacter("Static", 31))).toBe(31);
    expect(
      getCharacterActiveSpriteCount(
        makeCharacter("Live2D", 5, {
          avatar_type: "live2d",
          avatars: { live2d: { emotion_tags: "", model_path: "model.json", sprites: makeSprites(34) } },
        }),
      ),
    ).toBe(34);
  });

  it("matches only characters strictly above threshold 30, deduplicated, using display_name", () => {
    expect(SMART_SPRITE_RECOMMENDATION_THRESHOLD).toBe(30);
    const chars = [
      makeCharacter("Exact30", 30),
      makeCharacter("Over31", 31),
      makeCharacter(SELF_PERSONA_NAME, 35, { display_name: "Player Alias", id: SELF_PERSONA_ID }),
    ];

    const result = findHighSpriteCountCharacters(["Exact30", "Over31", "Over31", SELF_PERSONA_NAME, "Missing"], chars);
    expect(result).toEqual([
      { displayName: "Over31", name: "Over31", spriteCount: 31 },
      { displayName: "Player Alias", name: SELF_PERSONA_NAME, spriteCount: 35 },
    ]);
  });
});
