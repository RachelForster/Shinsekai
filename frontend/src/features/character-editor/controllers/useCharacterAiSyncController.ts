import { useCallback, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { QueryClient } from "@tanstack/react-query";

import type { Character } from "../../../entities/config/types";
import { writeCharacterCatalog } from "../characterCatalogCache";
import { characterKey } from "../characterSelection";
import type { UnsavedCharacterEditsStore } from "./useUnsavedCharacterEdits";

interface UseCharacterAiSyncControllerOptions {
  activeCharacterKeyRef: MutableRefObject<string>;
  /** The key of the new-character form that is open, or was opened last. */
  createFormKeyRef: MutableRefObject<string>;
  deletedCharacterKeysRef: MutableRefObject<Set<string>>;
  identityMutationEpochRef: MutableRefObject<number>;
  identityPendingRef: MutableRefObject<boolean>;
  inCreateModeRef: MutableRefObject<boolean>;
  markUnconfirmedRow: (row: Character) => void;
  /** What the open character goes by without its id. */
  openNameKeyRef: MutableRefObject<string>;
  queryClient: QueryClient;
  setDraft: Dispatch<SetStateAction<Character>>;
  unsavedEdits: UnsavedCharacterEditsStore;
}

export interface SyncGeneratedSettingInput {
  characterBrief?: string;
  characterSetting: string;
  committedName: string;
  identityEpoch: number;
  name: string;
  sourceKey: string;
  wasCreating: boolean;
}

/** Coordinates AI action serialization and guarded cache/draft synchronization for character settings. */
export function useCharacterAiSyncController({
  activeCharacterKeyRef,
  createFormKeyRef,
  deletedCharacterKeysRef,
  identityMutationEpochRef,
  identityPendingRef,
  inCreateModeRef,
  markUnconfirmedRow,
  openNameKeyRef,
  queryClient,
  setDraft,
  unsavedEdits,
}: UseCharacterAiSyncControllerOptions) {
  const [pendingAiActionsCount, setPendingAiActionsCount] = useState(0);
  const pendingAiActionsRef = useRef(0);

  const aiActionPending = pendingAiActionsCount > 0;

  const tryBeginAiAction = useCallback(() => {
    if (identityPendingRef.current) {
      return null;
    }
    pendingAiActionsRef.current += 1;
    setPendingAiActionsCount(pendingAiActionsRef.current);
    const identityEpoch = identityMutationEpochRef.current;
    let released = false;
    return {
      identityEpoch,
      release: () => {
        if (released) {
          return;
        }
        released = true;
        pendingAiActionsRef.current = Math.max(0, pendingAiActionsRef.current - 1);
        setPendingAiActionsCount(pendingAiActionsRef.current);
      },
    };
  }, [identityMutationEpochRef, identityPendingRef]);

  const isSelectionActive = useCallback(
    (sourceKey: string, wasCreating: boolean) =>
      inCreateModeRef.current === wasCreating &&
      (wasCreating
        ? createFormKeyRef.current === sourceKey
        : activeCharacterKeyRef.current === sourceKey || openNameKeyRef.current === sourceKey),
    [activeCharacterKeyRef, createFormKeyRef, inCreateModeRef, openNameKeyRef],
  );

  const syncGeneratedSetting = useCallback(
    ({
      characterBrief,
      characterSetting,
      committedName,
      identityEpoch,
      name,
      sourceKey,
      wasCreating,
    }: SyncGeneratedSettingInput) => {
      const isDeleted = Boolean(
        (sourceKey && deletedCharacterKeysRef.current.has(sourceKey)) ||
        (committedName && deletedCharacterKeysRef.current.has(`name:${committedName}`)),
      );
      if (
        !wasCreating &&
        committedName &&
        committedName === name &&
        !isDeleted &&
        identityMutationEpochRef.current === identityEpoch
      ) {
        const isSource = (item: Character) => characterKey(item) === sourceKey || item.name === committedName;
        const rows = writeCharacterCatalog(queryClient, (current) =>
          current.map((item) => {
            if (!isSource(item)) {
              return item;
            }
            return {
              ...item,
              character_brief: characterBrief ?? item.character_brief ?? "",
              character_setting: characterSetting,
            };
          }),
        );
        const written = rows.find(isSource);
        if (written) {
          markUnconfirmedRow(written);
          unsavedEdits.amend(sourceKey, {
            character_brief: written.character_brief,
            character_setting: characterSetting,
          });
        }
      }
      if (isSelectionActive(sourceKey, wasCreating)) {
        setDraft((current) => ({
          ...current,
          character_brief: characterBrief ?? current.character_brief ?? "",
          character_setting: characterSetting,
        }));
      }
    },
    [
      deletedCharacterKeysRef,
      identityMutationEpochRef,
      isSelectionActive,
      markUnconfirmedRow,
      queryClient,
      setDraft,
      unsavedEdits,
    ],
  );

  return {
    aiActionPending,
    isSelectionActive,
    pendingAiActionsRef,
    syncGeneratedSetting,
    tryBeginAiAction,
  };
}
