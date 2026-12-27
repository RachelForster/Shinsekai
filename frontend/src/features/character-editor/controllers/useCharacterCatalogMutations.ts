import { useCallback, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { useMutation, type QueryClient } from "@tanstack/react-query";

import {
  charactersQueryKey,
  deleteCharacter,
  exportCharacter,
  importCharacters,
  saveCharacter,
} from "../../../entities/character/repository";
import { relationQueryKey } from "../../../entities/character-relation/repository";
import type { Character } from "../../../entities/config/types";
import { templatesQueryKey } from "../../../entities/template/repository";
import { useI18n } from "../../../shared/i18n";
import { formatPlatformError } from "../../../shared/platform/errors";
import type { TemplateLaunchSession } from "../../../shared/platform/types";
import { useToast } from "../../../shared/ui";
import { findCatalogCharacter, writeCharacterCatalog } from "../characterCatalogCache";
import type { CharacterImportGuide } from "../characterContext";
import { mergeSavedCharacter } from "../characterDraftMerge";
import { buildCommittedCharacterPayload, createCharacter, upsertCatalogCharacter } from "../characterEditorUtils";
import { characterKey, characterNameKey } from "../characterSelection";
import type { CharacterJob } from "../characterWork";
import { useCharacterBatchMutations } from "./useCharacterBatchMutations";
import type { UnsavedCharacterEditsStore } from "./useUnsavedCharacterEdits";

interface UseCharacterCatalogMutationsOptions {
  activeCharacterKeyRef: MutableRefObject<string>;
  applyCreatedCharacter: (character: Character, sent: Character, sourceKey: string) => void;
  beginCharacterJob: (key: string, kind?: CharacterJob["kind"]) => () => void;
  cancelAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  deletedCharacterKeysRef: MutableRefObject<Set<string>>;
  discardAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  identityMutationEpochRef: MutableRefObject<number>;
  identityPendingRef: MutableRefObject<boolean>;
  isCreatingRef: MutableRefObject<boolean>;
  onCardImportGuide?: (guide: CharacterImportGuide) => void;
  /** Shows an imported character, unless something else has been opened since the import from `sourceKey` began. */
  openImportedCharacter: (name: string, sourceKey: string) => void;
  queryClient: QueryClient;
  restoreAutoSaveRef: MutableRefObject<(targetKey?: string) => void>;
  setDraft: Dispatch<SetStateAction<Character>>;
  setIdentitySavingField: Dispatch<SetStateAction<"name" | "sprite_prefix" | null>>;
  setNameError: Dispatch<SetStateAction<string>>;
  setPendingDelete: Dispatch<SetStateAction<Pick<Character, "name" | "id"> | null>>;
  setPronunciationText: Dispatch<SetStateAction<string>>;
  setSelectedName: Dispatch<SetStateAction<string>>;
  setSpritePrefixError: Dispatch<SetStateAction<string>>;
  setSpritePrefixTouched: Dispatch<SetStateAction<boolean>>;
  setSyncedCharacterKey: Dispatch<SetStateAction<string>>;
  trackSave: <T>(key: string, character: Partial<Character>, save: () => Promise<T>) => Promise<T>;
  unsavedEdits: Pick<UnsavedCharacterEditsStore, "forget">;
  whenSavesEnd: (key: string, endRename?: () => void) => Promise<void>;
}

export function useCharacterCatalogMutations({
  activeCharacterKeyRef,
  applyCreatedCharacter,
  beginCharacterJob,
  cancelAutoSaveRef,
  deletedCharacterKeysRef,
  discardAutoSaveRef,
  identityMutationEpochRef,
  identityPendingRef,
  isCreatingRef,
  onCardImportGuide,
  openImportedCharacter,
  queryClient,
  restoreAutoSaveRef,
  setDraft,
  setIdentitySavingField,
  setNameError,
  setPendingDelete,
  setPronunciationText,
  setSelectedName,
  setSpritePrefixError,
  setSpritePrefixTouched,
  setSyncedCharacterKey,
  trackSave,
  unsavedEdits,
  whenSavesEnd,
}: UseCharacterCatalogMutationsOptions) {
  const { showToast } = useToast();
  const { t } = useI18n();
  const identityInFlightRef = useRef<Promise<{ id?: string; name: string; originalName: string } | undefined> | null>(
    null,
  );
  const batchDeleteInFlightRef = useRef<Promise<unknown> | null>(null);

  const syncRenamedCharacterCaches = useCallback(
    (oldName: string | undefined, newName: string) => {
      if (!oldName || oldName === newName) {
        return;
      }
      void queryClient.invalidateQueries({ queryKey: relationQueryKey });
      void queryClient.invalidateQueries({ queryKey: charactersQueryKey });
      void queryClient.invalidateQueries({ queryKey: ["knowledge", "binding-names"] });
      queryClient.setQueryData<TemplateLaunchSession | null>([...templatesQueryKey, "session"], (current) =>
        current
          ? {
              ...current,
              playerCharacter: current.playerCharacter === oldName ? newName : current.playerCharacter,
              primaryCharacters: current.primaryCharacters?.map((name) => (name === oldName ? newName : name)),
              selectedCharacters: current.selectedCharacters.map((name) => (name === oldName ? newName : name)),
            }
          : current,
      );
      void queryClient.invalidateQueries({ queryKey: [...templatesQueryKey, "session"] });
    },
    [queryClient],
  );

  const saveMutation = useMutation({
    mutationFn: ({ character }: { character: Character; sourceKey: string }) => saveCharacter(character),
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("character.error.saveFallback"),
        title: t("common.saveFailed"),
      });
    },
    onSuccess(character, variables) {
      deletedCharacterKeysRef.current.delete(characterKey(character));
      deletedCharacterKeysRef.current.delete(characterNameKey(character));
      applyCreatedCharacter(character, variables.character, variables.sourceKey);
      showToast({ kind: "success", title: t("character.toast.saved") });
    },
  });

  const identityMutation = useMutation({
    mutationFn: async ({
      character,
      originalName,
      sourceKey,
      syncedText,
    }: {
      character: Character;
      field: "name" | "sprite_prefix";
      originalName: string;
      sourceKey: string;
      syncedText?: { previousBrief: string; previousSetting: string };
    }) => {
      const formerRow = findCatalogCharacter(queryClient, sourceKey);
      if (batchDeleteInFlightRef.current) {
        await batchDeleteInFlightRef.current.catch(() => undefined);
      }
      if (
        deletedCharacterKeysRef.current.has(sourceKey) ||
        deletedCharacterKeysRef.current.has(`name:${originalName}`)
      ) {
        return character;
      }
      const endRename = beginCharacterJob(sourceKey, "rename");
      try {
        await discardAutoSaveRef.current(sourceKey);
        await whenSavesEnd(sourceKey, endRename);
        // The save that was still running may have changed the row since the name was confirmed.
        const row = findCatalogCharacter(queryClient, sourceKey);
        // An imported model brings its own format, unless another one was picked by hand before the name was confirmed.
        const isFormatPicked = character.avatar_type !== formerRow?.avatar_type;
        const typedCharacter = row && !isFormatPicked ? { ...character, avatar_type: row.avatar_type } : character;
        const committed = row
          ? buildCommittedCharacterPayload(typedCharacter, character.pronunciation_map, row, character)
          : character;
        // The fields still show the text from before the new name was put into it.
        const typed = syncedText
          ? { ...committed, character_brief: syncedText.previousBrief, character_setting: syncedText.previousSetting }
          : committed;
        const request = trackSave(sourceKey, typed, () => saveCharacter(committed, originalName));
        identityInFlightRef.current = request.then(
          (saved) => ({ id: saved.id, name: saved.name, originalName }),
          () => undefined,
        );
        return await request;
      } finally {
        identityInFlightRef.current = null;
        endRename();
      }
    },
    // Counts as a rename only once it starts: it may wait for a batch delete, and that one waits for renames.
    onMutate: ({ sourceKey }) => beginCharacterJob(sourceKey),
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("character.error.saveFallback"),
        title: t("common.saveFailed"),
      });
    },
    onSettled(_character, _error, _variables, endJob) {
      identityPendingRef.current = false;
      setIdentitySavingField(null);
      endJob?.();
    },
    onSuccess(character, variables) {
      identityMutationEpochRef.current += 1;
      if (
        deletedCharacterKeysRef.current.has(variables.sourceKey) ||
        deletedCharacterKeysRef.current.has(`name:${variables.originalName}`)
      ) {
        return;
      }
      const nextKey = characterKey(character);
      writeCharacterCatalog(queryClient, (current) =>
        upsertCatalogCharacter(current, character, variables.originalName),
      );
      syncRenamedCharacterCaches(variables.originalName, character.name);
      if (!isCreatingRef.current && [variables.sourceKey, nextKey].includes(activeCharacterKeyRef.current)) {
        activeCharacterKeyRef.current = nextKey;
        setSyncedCharacterKey(nextKey);
        setSelectedName(character.name);
        setDraft((current) => ({
          ...current,
          ...(character.id ? { id: character.id } : {}),
          avatars: {
            ...current.avatars,
            ...character.avatars,
          },
          ...(variables.syncedText && (current.character_brief ?? "") === variables.syncedText.previousBrief
            ? { character_brief: character.character_brief ?? "" }
            : {}),
          ...(variables.syncedText && current.character_setting === variables.syncedText.previousSetting
            ? { character_setting: character.character_setting }
            : {}),
          default_sprite_group: character.default_sprite_group,
          display_name: character.display_name,
          fallback_to_default_group: character.fallback_to_default_group,
          ...((current.gpt_model_path?.trim() || "") === (variables.character.gpt_model_path?.trim() || "")
            ? { gpt_model_path: character.gpt_model_path ?? "" }
            : {}),
          is_builtin: character.is_builtin,
          name: variables.field === "name" ? character.name : current.name,
          pinned: character.pinned,
          portrait_crop: character.portrait_crop,
          portrait_sprite_index: character.portrait_sprite_index,
          ...((current.refer_audio_path?.trim() || "") === (variables.character.refer_audio_path?.trim() || "")
            ? { refer_audio_path: character.refer_audio_path ?? "" }
            : {}),
          ...((current.sovits_model_path?.trim() || "") === (variables.character.sovits_model_path?.trim() || "")
            ? { sovits_model_path: character.sovits_model_path ?? "" }
            : {}),
          sprite_groups: character.sprite_groups,
          sprite_prefix: variables.field === "sprite_prefix" ? character.sprite_prefix : current.sprite_prefix,
          sprite_transitions: character.sprite_transitions,
          sprites: mergeSavedCharacter(current, variables.character, character).sprites,
          undeletable: character.undeletable,
          voice_references: character.voice_references ?? [],
        }));
        if (variables.field === "name") {
          setNameError("");
        } else {
          setSpritePrefixError("");
        }
      }
      showToast({ kind: "success", title: t("character.toast.saved") });
    },
  });

  /** Takes deleted characters out of every list on screen; the next one opens by itself. */
  const forgetCharacters = useCallback(
    (isDeleted: (row: Character) => boolean, formerNames: Iterable<string>) => {
      const deleted = (queryClient.getQueryData<Character[]>(charactersQueryKey) ?? []).filter(isDeleted);
      deleted.forEach(unsavedEdits.forget);
      const names = new Set([...formerNames, ...deleted.map((row) => row.name)]);
      const remaining = queryClient.setQueryData<Character[]>(charactersQueryKey, (rows = []) =>
        rows.filter((row) => !isDeleted(row)),
      );
      if (!remaining?.length) {
        setDraft(createCharacter());
        setPronunciationText("");
        setSpritePrefixTouched(false);
        setNameError("");
        setSpritePrefixError("");
      }
      setSelectedName((current) => (names.has(current) ? "" : current));
      void queryClient.invalidateQueries({ queryKey: charactersQueryKey });
      void queryClient.invalidateQueries({ queryKey: ["knowledge", "instances"] });
      void queryClient.invalidateQueries({ queryKey: ["knowledge", "binding-names"] });
      queryClient.setQueryData<TemplateLaunchSession | null>([...templatesQueryKey, "session"], (current) => {
        if (!current) {
          return current;
        }
        const primaryCharacters = current.primaryCharacters?.filter((name) => !names.has(name));
        return {
          ...current,
          characterPromptMode:
            current.characterPromptMode === "compact" && !primaryCharacters?.length
              ? undefined
              : current.characterPromptMode,
          playerCharacter: current.playerCharacter && names.has(current.playerCharacter) ? "" : current.playerCharacter,
          primaryCharacters,
          selectedCharacters: current.selectedCharacters.filter((name) => !names.has(name)),
        };
      });
    },
    [
      queryClient,
      setDraft,
      setNameError,
      setPronunciationText,
      setSelectedName,
      setSpritePrefixError,
      setSpritePrefixTouched,
      unsavedEdits,
    ],
  );

  const deleteMutation = useMutation({
    mutationFn: async ({ name: targetName, id }: Pick<Character, "name" | "id">) => {
      const targetKey = id || `name:${targetName}`;
      deletedCharacterKeysRef.current.add(targetKey);
      deletedCharacterKeysRef.current.add(`name:${targetName}`);
      await cancelAutoSaveRef.current(targetKey);
      await whenSavesEnd(targetKey);
      // A rename that was still running has given it another name.
      const currentName = findCatalogCharacter(queryClient, targetKey)?.name ?? targetName;
      return id ? deleteCharacter(currentName, id) : deleteCharacter(currentName);
    },
    onMutate: ({ name, id }) => beginCharacterJob(characterKey({ id, name })),
    onSettled(_result, _error, _target, endJob) {
      endJob?.();
    },
    onSuccess(_result, { name: deletedName, id }) {
      forgetCharacters((row) => (id ? row.id === id : row.name === deletedName), [deletedName]);
      setPendingDelete(null);
      showToast({ kind: "success", title: t("character.toast.deleted") });
    },
    onError(error, { name: deletedName, id }) {
      if (id) {
        deletedCharacterKeysRef.current.delete(id);
      }
      deletedCharacterKeysRef.current.delete(`name:${deletedName}`);
      restoreAutoSaveRef.current(characterKey({ id, name: deletedName }));
      // Replies about the character were not taken in while it was being deleted.
      void queryClient.invalidateQueries({ queryKey: charactersQueryKey });
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("character.error.deleteFallback"),
        title: t("common.deleteFailed"),
      });
    },
  });

  const importMutation = useMutation({
    mutationFn: ({ items }: { items: string[]; sourceKey: string | null }) => importCharacters(items),
    onSuccess(imported, { items, sourceKey }) {
      for (const item of imported) {
        if (item.id) {
          deletedCharacterKeysRef.current.delete(item.id);
        }
        deletedCharacterKeysRef.current.delete(`name:${item.name}`);
      }
      queryClient.invalidateQueries({ queryKey: charactersQueryKey });
      if (imported.some((item) => item.import_meta?.lorebook?.bound)) {
        void queryClient.invalidateQueries({ queryKey: ["knowledge"] });
      }
      const lastImported = imported[imported.length - 1];
      if (lastImported) {
        if (sourceKey !== null) {
          openImportedCharacter(lastImported.name, sourceKey);
        }
        const hasCardMeta = Boolean(lastImported.import_meta);
        const hasCardExt = items.some((path) => /\.(png|json|charx)$/i.test(path));
        if (hasCardMeta || hasCardExt) {
          const lorebook = lastImported.import_meta?.lorebook ?? null;
          onCardImportGuide?.({
            characterName: lastImported.name,
            lorebook,
            spriteCount: lastImported.import_meta?.spriteCount ?? lastImported.sprites?.length ?? 0,
          });
          if (lorebook?.bound) {
            showToast({
              kind: "success",
              message: t("character.toast.importLorebookBound", {
                count: lorebook.savedCount || lorebook.entryCount,
                name: lastImported.name,
              }),
              title: t("character.toast.importComplete", { count: imported.length }),
            });
            return;
          }
        }
      }
      showToast({ kind: "success", title: t("character.toast.importComplete", { count: imported.length }) });
    },
    onError(error) {
      showToast({
        kind: "error",
        message: formatPlatformError(error, t) || t("character.error.importFallback"),
        title: t("common.importFailed"),
      });
    },
  });

  const exportMutation = useMutation({
    mutationFn: (name: string) => exportCharacter(name),
    onSuccess(path) {
      showToast({ kind: "success", message: path, title: t("character.toast.exportComplete") });
    },
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("character.error.exportFallback"),
        title: t("common.exportFailed"),
      });
    },
  });

  const batch = useCharacterBatchMutations({
    batchDeleteInFlightRef,
    beginCharacterJob,
    cancelAutoSaveRef,
    deletedCharacterKeysRef,
    forgetCharacters,
    identityInFlightRef,
    queryClient,
    restoreAutoSaveRef,
    whenSavesEnd,
  });

  return {
    ...batch,
    deleteMutation,
    exportMutation,
    identityMutation,
    importMutation,
    saveMutation,
    syncRenamedCharacterCaches,
  };
}
