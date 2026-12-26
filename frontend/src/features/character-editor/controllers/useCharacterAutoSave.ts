import { useCallback, useEffect, useMemo, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { QueryClient } from "@tanstack/react-query";

import { charactersQueryKey, saveCharacter } from "../../../entities/character/repository";
import type { Character } from "../../../entities/config/types";
import { useDebouncedAutoSave } from "../../../shared/hooks/useDebouncedAutoSave";
import { useI18n } from "../../../shared/i18n";
import { useToast } from "../../../shared/ui";
import { findCatalogCharacter, requestCharacterRow } from "../characterCatalogCache";
import {
  buildCommittedCharacterPayload,
  pronunciationTextToMap,
  serializeCharacterNonIdentity,
} from "../characterEditorUtils";

export interface CharacterSavePayload {
  character: Character;
  originalName: string;
}

interface UseCharacterAutoSaveOptions {
  activeCharacterKeyRef: MutableRefObject<string>;
  /** Whether the open character was held back from being saved, as of its last appearance on the page. */
  autoSavePausedRef: MutableRefObject<boolean>;
  beginCharacterJob: (key: string, kind: "save") => () => void;
  cancelAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  data: Character[];
  deletedCharacterKeysRef: MutableRefObject<Set<string>>;
  discardAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  draft: Character;
  enabled: boolean;
  isCreatingRef: MutableRefObject<boolean>;
  isDraftSynced: boolean;
  pronunciationText: string;
  queryClient: QueryClient;
  rescheduleToken: number;
  restoreAutoSaveRef: MutableRefObject<(targetKey?: string) => void>;
  saveClosedCharacterRef: MutableRefObject<(key: string, payload: CharacterSavePayload) => void>;
  selected: Character | undefined;
  setDraft: Dispatch<SetStateAction<Character>>;
  setSyncedCharacterKey: Dispatch<SetStateAction<string>>;
  trackSave: <T>(key: string, character: Character, save: () => Promise<T>) => Promise<T>;
  upsertCharacterInCache: (character: Character, originalName?: string) => void;
  validateFields: (character: Character) => string[];
}

/** Saves what is typed in the open character, apart from its name and sprite prefix, which are confirmed by hand. */
export function useCharacterAutoSave({
  activeCharacterKeyRef,
  autoSavePausedRef,
  beginCharacterJob,
  cancelAutoSaveRef,
  data,
  deletedCharacterKeysRef,
  discardAutoSaveRef,
  draft,
  enabled,
  isCreatingRef,
  isDraftSynced,
  pronunciationText,
  queryClient,
  rescheduleToken,
  restoreAutoSaveRef,
  saveClosedCharacterRef,
  selected,
  setDraft,
  setSyncedCharacterKey,
  trackSave,
  upsertCharacterInCache,
  validateFields,
}: UseCharacterAutoSaveOptions) {
  const { showToast } = useToast();
  const { t } = useI18n();

  const currentPronunciationMap = useMemo(() => pronunciationTextToMap(pronunciationText), [pronunciationText]);
  const baselineKey = useMemo(() => (selected ? serializeCharacterNonIdentity(selected) : ""), [selected]);
  const currentKey = useMemo(
    () => (selected ? serializeCharacterNonIdentity(draft, currentPronunciationMap) : ""),
    [currentPronunciationMap, draft, selected],
  );

  const resolveLatestSelectedCharacter = useCallback((): Character | undefined => {
    if (!selected) {
      return undefined;
    }
    const catalog = queryClient.getQueryData<Character[]>(charactersQueryKey) ?? data;
    return (
      (selected.id ? catalog.find((item) => item.id === selected.id) : undefined) ??
      catalog.find((item) => item.name === selected.name) ??
      selected
    );
  }, [data, queryClient, selected]);

  const autoSave = useDebouncedAutoSave<CharacterSavePayload>({
    baselineKey,
    buildPayload: () => {
      const latestSelected = resolveLatestSelectedCharacter() ?? selected!;
      return {
        character: buildCommittedCharacterPayload(draft, currentPronunciationMap, latestSelected),
        originalName: latestSelected.name,
      };
    },
    currentKey,
    enabled,
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("character.error.saveFallback"),
        title: t("common.saveFailed"),
      });
    },
    async onSave({ character, originalName }, { resetKey }) {
      const endJob = beginCharacterJob(resetKey, "save");
      try {
        const saved = await requestCharacterRow(queryClient, resetKey, () =>
          trackSave(resetKey, character, () => saveCharacter(character, originalName)),
        );
        if (
          !findCatalogCharacter(queryClient, resetKey) &&
          (deletedCharacterKeysRef.current.has(resetKey) || deletedCharacterKeysRef.current.has(`name:${originalName}`))
        ) {
          return;
        }
        // The list takes the reply also when something else has taken over from this save: whatever is sent next builds
        // on the row.
        upsertCharacterInCache(saved, originalName);
        if (saved.id && !isCreatingRef.current && activeCharacterKeyRef.current === resetKey) {
          activeCharacterKeyRef.current = saved.id;
          setSyncedCharacterKey(saved.id);
          setDraft((current) => (current.id ? current : { ...current, id: saved.id }));
        }
      } finally {
        endJob();
      }
    },
    opensLatestDraft: true,
    rescheduleToken,
    resetKey: selected ? selected.id || `name:${selected.name}` : "__creating__",
    validate: ({ character }) => {
      const errors = validateFields(character);
      return errors.length ? errors.join("\n") : null;
    },
  });
  cancelAutoSaveRef.current = autoSave.cancel;
  discardAutoSaveRef.current = autoSave.discardPending;
  restoreAutoSaveRef.current = autoSave.restore;
  saveClosedCharacterRef.current = (key, payload) =>
    autoSave.saveClosed({ currentKey: serializeCharacterNonIdentity(payload.character), payload, resetKey: key });

  useEffect(() => {
    if (isDraftSynced) {
      autoSavePausedRef.current = !enabled;
    }
  }, [autoSavePausedRef, enabled, isDraftSynced]);

  return { autoSave, currentPronunciationMap, resolveLatestSelectedCharacter };
}
