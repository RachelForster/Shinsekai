import type { Character } from "../../entities/config/types";
import { isSelfPersonaCharacter } from "./characterEditorUtils";

const SELECTION_KEY = "shinsekai.character-editor.last";

/** What a character without an id goes by, and what it went by before it got one. */
export function characterNameKey(character: Pick<Character, "name">): string {
  return `name:${character.name}`;
}

/** What tells one character from another while the page works on it. */
export function characterKey(character: Pick<Character, "id" | "name">): string {
  return character.id || characterNameKey(character);
}

export function rememberSelection(character: Character) {
  try {
    localStorage.setItem(SELECTION_KEY, JSON.stringify({ id: character.id, name: character.name }));
  } catch {
    /* Private browsing still allows editing. */
  }
}

export function previousCharacter(characters: Character[]) {
  try {
    const last = JSON.parse(localStorage.getItem(SELECTION_KEY) || "null");
    const match = last && characters.find((c) => (last.id ? c.id === last.id : c.name === last.name));
    if (match) return match as Character;
  } catch {
    /* A missing or invalid entry has no preference. */
  }
  return characters.find((c) => !isSelfPersonaCharacter(c)) ?? characters[0];
}
