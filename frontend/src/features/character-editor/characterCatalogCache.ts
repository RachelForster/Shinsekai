import type { QueryClient } from "@tanstack/react-query";

import { charactersQueryKey } from "../../entities/character/repository";
import type { Character } from "../../entities/config/types";
import { mergeSavedCharacter } from "./characterDraftMerge";
import { characterKey, characterNameKey } from "./characterSelection";

/** Brings a change that the server has taken into the loaded character list. */
export function writeCharacterCatalog(
  queryClient: QueryClient,
  update: (current: Character[]) => Character[],
): Character[] {
  const rows = queryClient.setQueryData<Character[]>(charactersQueryKey, (current = []) => update(current)) ?? [];
  if (queryClient.isFetching({ exact: true, queryKey: charactersQueryKey }) > 0) {
    // That list was asked for before this change, and would bring the former data back.
    void queryClient.invalidateQueries({ exact: true, queryKey: charactersQueryKey });
  }
  return rows;
}

/** Puts a server reply in place of the row it is about; a character that is gone by then does not come back. */
export function replaceCatalogCharacter(current: Character[], character: Character): Character[] {
  return current.map((item) =>
    (character.id && item.id === character.id) || item.name === character.name ? character : item,
  );
}

/** What the loaded character list holds now for a key, also when the character has received its id since. */
export function findCatalogCharacter(queryClient: QueryClient, key: string): Character | undefined {
  const rows = queryClient.getQueryData<Character[]>(charactersQueryKey) ?? [];
  return rows.find((item) => characterKey(item) === key) ?? rows.find((item) => characterNameKey(item) === key);
}

/**
 * Asks for a change of a listed character, and answers with the row as it has to be listed then. The reply holds the
 * whole character as of its own moment: only what the request has changed counts, and whatever another reply has
 * brought into the row meanwhile stays.
 */
export async function requestCharacterRow(
  queryClient: QueryClient,
  key: string,
  request: () => Promise<Character>,
): Promise<Character> {
  const before = findCatalogCharacter(queryClient, key);
  const saved = await request();
  const listed = before && findCatalogCharacter(queryClient, characterKey(before));
  return before && listed && listed !== before ? mergeSavedCharacter(listed, before, saved) : saved;
}
