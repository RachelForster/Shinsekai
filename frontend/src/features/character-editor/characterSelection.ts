import type { Character } from "../../entities/config/types";
import { isSelfPersonaCharacter } from "./characterEditorUtils";

const SELECTION_KEY = "shinsekai.character-editor.last";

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
