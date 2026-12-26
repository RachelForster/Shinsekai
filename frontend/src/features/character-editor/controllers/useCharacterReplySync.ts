import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { QueryClient } from "@tanstack/react-query";

import type { Character } from "../../../entities/config/types";
import { findCatalogCharacter, replaceCatalogCharacter, writeCharacterCatalog } from "../characterCatalogCache";
import { mergeGeneratedSpritesIntoDraft, type UploadedCharacterOptions } from "../characterContext";
import { upsertCatalogCharacter } from "../characterEditorUtils";
import { characterKey, characterNameKey } from "../characterSelection";
import type { UnsavedCharacterEditsStore } from "./useUnsavedCharacterEdits";

interface UseCharacterReplySyncOptions {
  isCreatingRef: MutableRefObject<boolean>;
  isSelectionActive: (sourceKey: string, wasCreating: boolean) => boolean;
  loadDraft: (character: Character, sent?: Character) => void;
  queryClient: QueryClient;
  setDraft: Dispatch<SetStateAction<Character>>;
  setIsCreating: Dispatch<SetStateAction<boolean>>;
  setSelectedName: Dispatch<SetStateAction<string>>;
  unsavedEdits: UnsavedCharacterEditsStore;
}

/**
 * Where replies about a character arrive. The character list always takes them; the page itself, meaning its selection
 * and its draft, only when it still shows the character or the new-character form that they were asked for.
 */
export function useCharacterReplySync({
  isCreatingRef,
  isSelectionActive,
  loadDraft,
  queryClient,
  setDraft,
  setIsCreating,
  setSelectedName,
  unsavedEdits,
}: UseCharacterReplySyncOptions) {
  const isOpen = useCallback(
    (character: Character) =>
      isSelectionActive(characterKey(character), false) || isSelectionActive(characterNameKey(character), false),
    [isSelectionActive],
  );

  const upsertCharacterInCache = useCallback(
    (character: Character, originalName?: string) => {
      writeCharacterCatalog(queryClient, (current) => upsertCatalogCharacter(current, character, originalName));
    },
    [queryClient],
  );

  const replaceCharacterInCache = useCallback(
    (character: Character) => {
      writeCharacterCatalog(queryClient, (current) => replaceCatalogCharacter(current, character));
    },
    [queryClient],
  );

  const updateCharacterInCache = useCallback(
    (sourceKey: string, changes: Partial<Character>) => {
      writeCharacterCatalog(queryClient, (current) =>
        current.map((item) =>
          characterKey(item) === sourceKey || characterNameKey(item) === sourceKey ? { ...item, ...changes } : item,
        ),
      );
    },
    [queryClient],
  );

  const openCharacter = useCallback(
    (character: Character, sent?: Character) => {
      isCreatingRef.current = false;
      setIsCreating(false);
      setSelectedName(character.name);
      loadDraft(character, sent);
    },
    [isCreatingRef, loadDraft, setIsCreating, setSelectedName],
  );

  /** The new character that was sent from a form is saved: it takes the place of that form, if that is still open. */
  const applyCreatedCharacter = useCallback(
    (character: Character, sent: Character, sourceKey: string) => {
      const formOpen = isSelectionActive(sourceKey, true);
      upsertCharacterInCache(character);
      if (formOpen) {
        openCharacter(character, sent);
      }
    },
    [isSelectionActive, openCharacter, upsertCharacterInCache],
  );

  const applyUploadedCharacter = useCallback(
    (character: Character, { saveFirst, sent, sourceKey }: UploadedCharacterOptions) => {
      if (saveFirst) {
        applyCreatedCharacter(character, sent, sourceKey);
      } else {
        replaceCharacterInCache(character);
      }
    },
    [applyCreatedCharacter, replaceCharacterInCache],
  );

  /** Shows a character that the server has put back to its preset; nothing of the former one is kept. */
  const applyResetCharacter = useCallback(
    (character: Character, formerName: string) => {
      const open = isOpen(character) || isSelectionActive(characterNameKey({ name: formerName }), false);
      unsavedEdits.forget({ id: character.id, name: formerName });
      upsertCharacterInCache(character, formerName);
      if (open) {
        openCharacter(character);
      }
    },
    [isOpen, isSelectionActive, openCharacter, unsavedEdits, upsertCharacterInCache],
  );

  const syncModelStateCharacter = useCallback(
    (character: Character) => {
      const changes = {
        ...(character.id ? { id: character.id } : {}),
        avatar_type: character.avatar_type,
        avatars: character.avatars,
      };
      const open = isOpen(character);
      // By its id first: it may have another name since the reply was written.
      const row =
        findCatalogCharacter(queryClient, characterKey(character)) ??
        findCatalogCharacter(queryClient, characterNameKey(character));
      if (row) {
        updateCharacterInCache(characterKey(row), changes);
      }
      if (open) {
        setDraft((current) => ({ ...current, ...changes }));
      }
    },
    [isOpen, queryClient, setDraft, updateCharacterInCache],
  );

  const applyGeneratedSprites = useCallback(
    (character: Character, replacedIndex?: number | number[]) => {
      replaceCharacterInCache(character);
      if (isOpen(character)) {
        setDraft((current) => mergeGeneratedSpritesIntoDraft(current, character, replacedIndex));
      }
    },
    [isOpen, replaceCharacterInCache, setDraft],
  );

  return {
    applyCreatedCharacter,
    applyGeneratedSprites,
    applyResetCharacter,
    applyUploadedCharacter,
    replaceCharacterInCache,
    syncModelStateCharacter,
    updateCharacterInCache,
    upsertCharacterInCache,
  };
}
