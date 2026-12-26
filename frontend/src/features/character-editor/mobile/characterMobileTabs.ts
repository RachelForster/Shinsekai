import type { MessageKey } from "../../../shared/i18n";

export const CHARACTER_MOBILE_TABS = ["profile", "persona", "sprites", "voice", "relations"] as const;

export type CharacterMobileTab = (typeof CHARACTER_MOBILE_TABS)[number];

export const CHARACTER_MOBILE_TAB_LABEL_KEYS: Record<CharacterMobileTab, MessageKey> = {
  persona: "character.mobile.tab.persona",
  profile: "character.mobile.tab.profile",
  relations: "character.mobile.tab.relations",
  sprites: "character.mobile.tab.sprites",
  voice: "character.mobile.tab.voice",
};

/** Which tab each section of the character page sits under on the phone. */
const TAB_BY_SECTION_ID: Record<string, CharacterMobileTab> = {
  "character-basic": "profile",
  "character-memory": "persona",
  "character-model-state": "sprites",
  "character-personality": "persona",
  "character-relations": "relations",
  "character-sprites": "sprites",
  "character-voice": "voice",
  "character-voice-references": "voice",
};

/** A section this list does not know (one a plugin adds) goes under the first tab. */
export function characterMobileTabForSection(sectionId: string): CharacterMobileTab {
  return TAB_BY_SECTION_ID[sectionId] ?? "profile";
}

export function normalizeCharacterMobileTab(value: string | null | undefined): CharacterMobileTab {
  return CHARACTER_MOBILE_TABS.find((tab) => tab === value) ?? "profile";
}
