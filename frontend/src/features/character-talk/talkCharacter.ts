import type { Character } from "../../shared/platform/types";
import { isSelfPersonaCharacter } from "../../shared/playerCharacterOptions";

const KEY = "shinsekai.quick-talk.character";

export function rememberTalkCharacter({ id, name }: Character) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ id, name }));
  } catch {
    // The choice still holds until the app closes with browser storage disabled.
  }
}

function lastTalkCharacter(): { id?: string; name?: string } | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    return null;
  }
}

/** Everyone there is to talk to. */
export function talkCast(characters: readonly Character[]): Character[] {
  return characters.filter((character) => !isSelfPersonaCharacter(character));
}

/** The character of the last talk, also after a rename; the first one when there was none. */
export function initialTalkCharacter(cast: readonly Character[]): Character | undefined {
  const last = lastTalkCharacter();
  return (
    cast.find((character) => last?.id && character.id === last.id) ??
    cast.find((character) => character.name === last?.name) ??
    cast[0]
  );
}
