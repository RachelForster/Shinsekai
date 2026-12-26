import { describe, expect, it } from "vitest";

import {
  CHARACTER_MOBILE_TABS,
  characterMobileTabForSection,
  normalizeCharacterMobileTab,
} from "../../../../features/character-editor/mobile/characterMobileTabs";
import {
  findMobileRouteCharacter,
  mobileCharacterPath,
  mobileCharacterRouteValue,
} from "../../../../features/character-editor/mobileCharacterRoute";
import { createCharacter } from "../../../../features/character-editor/characterEditorUtils";

describe("character tabs on the phone", () => {
  it("puts every section of the character page under one of the five tabs", () => {
    expect(CHARACTER_MOBILE_TABS).toEqual(["profile", "persona", "sprites", "voice", "relations"]);
    expect(characterMobileTabForSection("character-basic")).toBe("profile");
    expect(characterMobileTabForSection("character-personality")).toBe("persona");
    expect(characterMobileTabForSection("character-memory")).toBe("persona");
    expect(characterMobileTabForSection("character-model-state")).toBe("sprites");
    expect(characterMobileTabForSection("character-sprites")).toBe("sprites");
    expect(characterMobileTabForSection("character-voice")).toBe("voice");
    expect(characterMobileTabForSection("character-voice-references")).toBe("voice");
    expect(characterMobileTabForSection("character-relations")).toBe("relations");
  });

  it("keeps a section it does not know reachable, under the first tab", () => {
    expect(characterMobileTabForSection("plugin:example:extra")).toBe("profile");
  });

  it("reads the tab from the address", () => {
    expect(normalizeCharacterMobileTab("voice")).toBe("voice");
    expect(normalizeCharacterMobileTab("bogus")).toBe("profile");
    expect(normalizeCharacterMobileTab(null)).toBe("profile");
  });
});

describe("character addresses on the phone", () => {
  const withId = { ...createCharacter(), id: "id-1", name: "Mika" };
  const withoutId = { ...createCharacter(), name: "id-1" };

  it("uses the id, or the name when there is none", () => {
    expect(mobileCharacterRouteValue(withId)).toBe("id-1");
    expect(mobileCharacterRouteValue({ name: "Legacy & Co" })).toBe("Legacy & Co");
    expect(mobileCharacterPath("Legacy & Co", "sprites")).toBe(
      "/settings/characters?character=Legacy+%26+Co&tab=sprites",
    );
    expect(mobileCharacterPath("")).toBe("/settings/characters?character=");
  });

  it("looks a character up by id before name", () => {
    expect(findMobileRouteCharacter([withoutId, withId], "id-1")).toBe(withId);
    expect(findMobileRouteCharacter([withoutId], "id-1")).toBe(withoutId);
    expect(findMobileRouteCharacter([withId], "nobody")).toBeUndefined();
  });
});
