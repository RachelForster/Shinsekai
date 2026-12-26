import { describe, expect, it } from "vitest";

import { mergePronunciationText, mergeSavedCharacter } from "../../../features/character-editor/characterDraftMerge";
import { characterRow } from "./characterPageServer";

const base = characterRow("Mika");
const [first, second] = base.sprites;

describe("mergeSavedCharacter", () => {
  it("takes over what is new on the server and leaves what the user has changed", () => {
    const draft = { ...base, character_setting: "Typed" };
    const saved = { ...base, character_brief: "New brief", character_setting: "Server" };
    expect(mergeSavedCharacter(draft, base, saved)).toEqual({ ...saved, character_setting: "Typed" });
  });

  it("does not take a field that the save on its way changes, even after the user has put it back", () => {
    const saved = { ...base, character_setting: "On its way" };
    expect(mergeSavedCharacter(base, base, saved, { character_setting: "On its way" }).character_setting).toBe(
      base.character_setting,
    );
  });

  it("moves a typed tag along with its sprite when another sprite is deleted", () => {
    const draft = { ...base, emotion_tags: "Sprite 1: mika happy\nSprite 2: typed\n" };
    const saved = { ...base, emotion_tags: "Sprite 1: mika sad\n", sprites: [second] };
    const merged = mergeSavedCharacter(draft, base, saved);
    expect(merged.sprites).toEqual([second]);
    expect(merged.emotion_tags).toMatch(/typed\s*$/);
    expect(merged.emotion_tags.trim().split("\n")).toHaveLength(1);
  });

  it("takes the server's tags for every sprite the user has not tagged", () => {
    const draft = { ...base, emotion_tags: "Sprite 1: typed\nSprite 2: mika sad\n" };
    const saved = { ...base, emotion_tags: "Sprite 1: calm\nSprite 2: tired\n" };
    const [one, two] = mergeSavedCharacter(draft, base, saved).emotion_tags.trim().split("\n");
    expect(one).toMatch(/typed$/);
    expect(two).toMatch(/tired$/);
  });

  it("keeps the text typed for a sprite's voice when the server changes the same sprite", () => {
    const draft = { ...base, sprites: [{ ...first, voice_text: "Typed line" }, second] };
    const saved = { ...base, sprites: [{ ...first, group: "winter" }, second] };
    expect(mergeSavedCharacter(draft, base, saved).sprites).toEqual([
      { ...first, group: "winter", voice_text: "Typed line" },
      second,
    ]);
  });

  it("knows the sprites again when all their files have moved", () => {
    const draft = {
      ...base,
      emotion_tags: "Sprite 1: mika happy\nSprite 2: typed\n",
      sprites: [{ ...first, voice_text: "Typed line" }, second],
    };
    const [movedFirst, movedSecond] = base.sprites.map(({ path }) => ({ path: path.replace("mika", "moved") }));
    const saved = { ...base, sprites: [movedFirst, movedSecond] };
    const merged = mergeSavedCharacter(draft, base, saved);
    expect(merged.sprites).toEqual([{ ...movedFirst, voice_text: "Typed line" }, movedSecond]);
    expect(merged.emotion_tags).toMatch(/mika happy\n.*typed\n$/);
    expect(mergeSavedCharacter(merged, base, saved)).toBe(merged);
  });

  it("tells two sprites of the same file apart by their order", () => {
    const twice = { ...base, sprites: [first, first] };
    const draft = { ...twice, sprites: [first, { ...first, voice_text: "Second one" }] };
    const saved = { ...twice, sprites: [{ ...first, group: "winter" }, first] };
    expect(mergeSavedCharacter(draft, twice, saved).sprites).toEqual([
      { ...first, group: "winter" },
      { ...first, voice_text: "Second one" },
    ]);
  });
});

describe("a second merge of the same row", () => {
  it.each([
    ["nothing was typed", base],
    ["a tag was typed", { ...base, emotion_tags: "Sprite 1: typed\nSprite 2: mika sad\n" }],
    ["a text was typed", { ...base, character_setting: "Typed", sprites: [{ ...first, voice_text: "Typed" }, second] }],
  ])("changes nothing when %s", (_case, draft) => {
    const saved = {
      ...base,
      character_setting: "Server",
      emotion_tags: "Sprite 1: calm\nSprite 2: tired\nSprite 3: new\n",
      sprites: [{ ...first, group: "winter" }, second, { path: "data/sprite/mika/3.png" }],
    };
    const merged = mergeSavedCharacter(draft, base, saved);
    expect(merged).not.toEqual(draft);
    expect(mergeSavedCharacter(merged, base, saved)).toBe(merged);
  });
});

describe("mergePronunciationText", () => {
  const saved = { ...base, pronunciation_map: { Mika: "mee-ka" } };

  it("follows the server until the user has typed in it", () => {
    expect(mergePronunciationText("", base, saved)).toContain("mee-ka");
    expect(mergePronunciationText("Rin = reen", base, saved)).toBe("Rin = reen");
    expect(mergePronunciationText("", base, base)).toBe("");
  });
});
