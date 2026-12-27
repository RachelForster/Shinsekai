import type { Character } from "../../entities/config/types";

/** On the phone, `/settings/characters?character=<value>` is one character's screen; without it, the list. */
export const MOBILE_CHARACTER_PARAM = "character";

/** Which of the character screen's tabs is showing. */
export const MOBILE_CHARACTER_TAB_PARAM = "tab";

/** The value of `character` for a character that has not been created yet. */
export const MOBILE_NEW_CHARACTER_VALUE = "";

export const MOBILE_CHARACTERS_PATH = "/settings/characters";

/** What stands for a character in the address: its id, or its name when it has none. */
export function mobileCharacterRouteValue(character: Pick<Character, "id" | "name">): string {
  return character.id || character.name;
}

export function findMobileRouteCharacter(characters: Character[], value: string): Character | undefined {
  return characters.find((item) => item.id === value) ?? characters.find((item) => item.name === value);
}

export function mobileCharacterPath(value: string, tab?: string): string {
  const params = new URLSearchParams({ [MOBILE_CHARACTER_PARAM]: value });
  if (tab) {
    params.set(MOBILE_CHARACTER_TAB_PARAM, tab);
  }
  return `${MOBILE_CHARACTERS_PATH}?${params.toString()}`;
}
