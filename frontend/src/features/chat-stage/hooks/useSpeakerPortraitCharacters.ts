import { useEffect, useState } from "react";

import { charactersQueryKey, listCharacters } from "../../../entities/character/repository";
import type { Character } from "../../../entities/config/types";
import { useOptionalQueryClient } from "../../../shared/plugin/optionalQueryClient";

const EMPTY_CHARACTERS: readonly Character[] = [];

/**
 * Loads the character catalog lazily for off-stage speaker portraits only when the active theme
 * enables `dialog.speakerPortrait` and a React Query client is mounted.
 */
export function useSpeakerPortraitCharacters(enabled: boolean): readonly Character[] {
  const queryClient = useOptionalQueryClient();
  const [characters, setCharacters] = useState<readonly Character[]>(() => {
    if (!enabled || !queryClient) {
      return EMPTY_CHARACTERS;
    }
    const cached = queryClient.getQueryData<Character[]>(charactersQueryKey);
    return Array.isArray(cached) ? cached : EMPTY_CHARACTERS;
  });

  useEffect(() => {
    if (!enabled || !queryClient) {
      setCharacters(EMPTY_CHARACTERS);
      return;
    }
    let active = true;
    void queryClient
      .fetchQuery({
        queryFn: listCharacters,
        queryKey: charactersQueryKey,
        staleTime: 30_000,
      })
      .then((result) => {
        if (active) {
          setCharacters(Array.isArray(result) ? result : EMPTY_CHARACTERS);
        }
      })
      .catch(() => {
        if (active) {
          setCharacters(EMPTY_CHARACTERS);
        }
      });
    return () => {
      active = false;
    };
  }, [enabled, queryClient]);

  return characters;
}
