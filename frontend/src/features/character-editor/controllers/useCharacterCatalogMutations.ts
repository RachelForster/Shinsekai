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
import { runBatchSequence, useToast } from "../../../shared/ui";
import { type CharacterImportGuide, mergeSprites } from "../characterContext";
import { createCharacter, pronunciationMapToText, upsertCatalogCharacter } from "../characterEditorUtils";

interface UseCharacterCatalogMutationsOptions {
  activeCharacterKeyRef: MutableRefObject<string>;
  cancelAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  deletedCharacterKeysRef: MutableRefObject<Set<string>>;
  discardAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  identityMutationEpochRef: MutableRefObject<number>;
  identityPendingRef: MutableRefObject<boolean>;
  isCreatingRef: MutableRefObject<boolean>;
  onCardImportGuide?: (guide: CharacterImportGuide) => void;
  queryClient: QueryClient;
  restoreAutoSaveRef: MutableRefObject<(targetKey?: string) => void>;
  setDraft: Dispatch<SetStateAction<Character>>;
  setIdentitySavingField: Dispatch<SetStateAction<"name" | "sprite_prefix" | null>>;
  setIsCreating: Dispatch<SetStateAction<boolean>>;
  setNameError: Dispatch<SetStateAction<string>>;
  setPendingDelete: Dispatch<SetStateAction<Pick<Character, "name" | "id"> | null>>;
  setPronunciationText: Dispatch<SetStateAction<string>>;
  setSelectedName: Dispatch<SetStateAction<string>>;
  setSpritePrefixError: Dispatch<SetStateAction<string>>;
  setSpritePrefixTouched: Dispatch<SetStateAction<boolean>>;
  setSyncedCharacterKey: Dispatch<SetStateAction<string>>;
}

export function useCharacterCatalogMutations({
  activeCharacterKeyRef,
  cancelAutoSaveRef,
  deletedCharacterKeysRef,
  discardAutoSaveRef,
  identityMutationEpochRef,
  identityPendingRef,
  isCreatingRef,
  onCardImportGuide,
  queryClient,
  restoreAutoSaveRef,
  setDraft,
  setIdentitySavingField,
  setIsCreating,
  setNameError,
  setPendingDelete,
  setPronunciationText,
  setSelectedName,
  setSpritePrefixError,
  setSpritePrefixTouched,
  setSyncedCharacterKey,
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
    mutationFn: ({ character, originalName }: { character: Character; originalName?: string }) =>
      saveCharacter(character, originalName),
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("character.error.saveFallback"),
        title: t("common.saveFailed"),
      });
    },
    onSuccess(character, variables) {
      const nextKey = character.id || `name:${character.name}`;
      deletedCharacterKeysRef.current.delete(nextKey);
      deletedCharacterKeysRef.current.delete(`name:${character.name}`);
      isCreatingRef.current = false;
      activeCharacterKeyRef.current = nextKey;
      setSyncedCharacterKey(nextKey);
      queryClient.setQueryData<Character[]>(charactersQueryKey, (current = []) =>
        upsertCatalogCharacter(current, character, variables.originalName),
      );
      setIsCreating(false);
      setSpritePrefixTouched(false);
      setNameError("");
      setSpritePrefixError("");
      setSelectedName(character.name);
      setDraft(structuredClone(character));
      setPronunciationText(pronunciationMapToText(character.pronunciation_map));
      syncRenamedCharacterCaches(variables.originalName, character.name);
      showToast({ kind: "success", title: t("character.toast.saved") });
    },
  });

  const identityMutation = useMutation({
    mutationFn: async ({
      character,
      originalName,
      sourceKey,
    }: {
      character: Character;
      field: "name" | "sprite_prefix";
      originalName: string;
      sourceKey: string;
      syncedText?: { previousBrief: string; previousSetting: string };
    }) => {
      if (batchDeleteInFlightRef.current) {
        await batchDeleteInFlightRef.current.catch(() => undefined);
      }
      if (
        deletedCharacterKeysRef.current.has(sourceKey) ||
        deletedCharacterKeysRef.current.has(`name:${originalName}`)
      ) {
        return character;
      }
      await discardAutoSaveRef.current(sourceKey);
      const request = saveCharacter(character, originalName);
      const tracked = request.then(
        (saved) => ({ id: saved.id, name: saved.name, originalName }),
        () => undefined,
      );
      identityInFlightRef.current = tracked;
      try {
        return await request;
      } finally {
        if (identityInFlightRef.current === tracked) {
          identityInFlightRef.current = null;
        }
      }
    },
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("character.error.saveFallback"),
        title: t("common.saveFailed"),
      });
    },
    onSettled() {
      identityPendingRef.current = false;
      setIdentitySavingField(null);
    },
    onSuccess(character, variables) {
      identityMutationEpochRef.current += 1;
      if (
        deletedCharacterKeysRef.current.has(variables.sourceKey) ||
        deletedCharacterKeysRef.current.has(`name:${variables.originalName}`)
      ) {
        return;
      }
      const nextKey = character.id || `name:${character.name}`;
      queryClient.setQueryData<Character[]>(charactersQueryKey, (current = []) =>
        upsertCatalogCharacter(current, character, variables.originalName),
      );
      syncRenamedCharacterCaches(variables.originalName, character.name);
      if (!isCreatingRef.current && activeCharacterKeyRef.current === variables.sourceKey) {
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
          sprites: mergeSprites(character.sprites, current),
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

  const deleteMutation = useMutation({
    mutationFn: async ({ name: targetName, id }: Pick<Character, "name" | "id">) => {
      const targetKey = id || `name:${targetName}`;
      deletedCharacterKeysRef.current.add(targetKey);
      deletedCharacterKeysRef.current.add(`name:${targetName}`);
      await cancelAutoSaveRef.current(targetKey);
      return id ? deleteCharacter(targetName, id) : deleteCharacter(targetName);
    },
    onSuccess(_result, { name: deletedName, id }) {
      const remaining = queryClient.setQueryData<Character[]>(charactersQueryKey, (rows = []) =>
        rows.filter((row) => (id ? row.id !== id : row.name !== deletedName)),
      );
      if (!remaining?.length) {
        setDraft(createCharacter());
        setPronunciationText("");
        setSpritePrefixTouched(false);
        setNameError("");
        setSpritePrefixError("");
      }
      setSelectedName((current) => (current === deletedName ? "" : current));
      queryClient.invalidateQueries({ queryKey: charactersQueryKey });
      void queryClient.invalidateQueries({ queryKey: ["knowledge", "instances"] });
      void queryClient.invalidateQueries({ queryKey: ["knowledge", "binding-names"] });
      queryClient.setQueryData<TemplateLaunchSession | null>([...templatesQueryKey, "session"], (current) => {
        if (!current) {
          return current;
        }
        const primaryCharacters = current.primaryCharacters?.filter((name) => name !== deletedName);
        return {
          ...current,
          characterPromptMode:
            current.characterPromptMode === "compact" && !primaryCharacters?.length
              ? undefined
              : current.characterPromptMode,
          primaryCharacters,
          playerCharacter: current.playerCharacter === deletedName ? "" : current.playerCharacter,
          selectedCharacters: current.selectedCharacters.filter((name) => name !== deletedName),
        };
      });
      setPendingDelete(null);
      showToast({ kind: "success", title: t("character.toast.deleted") });
    },
    onError(error, { name: deletedName, id }) {
      const targetKey = id || `name:${deletedName}`;
      if (id) {
        deletedCharacterKeysRef.current.delete(id);
      }
      deletedCharacterKeysRef.current.delete(`name:${deletedName}`);
      restoreAutoSaveRef.current(targetKey);
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("character.error.deleteFallback"),
        title: t("common.deleteFailed"),
      });
    },
  });

  const importMutation = useMutation({
    mutationFn: importCharacters,
    onSuccess(imported, variables) {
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
        isCreatingRef.current = false;
        setIsCreating(false);
        setSelectedName(lastImported.name);
        const hasCardMeta = Boolean(lastImported.import_meta);
        const hasCardExt =
          Array.isArray(variables) &&
          variables.some((v) => /\.(png|json|charx)$/i.test(typeof v === "string" ? v : v.name));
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
    mutationFn: exportCharacter,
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

  const batchDeleteCharacters = useCallback(
    async (targets: Character[]): Promise<string[]> => {
      if (targets.length === 0) {
        return [];
      }
      const identityResult = identityInFlightRef.current
        ? await identityInFlightRef.current.catch(() => undefined)
        : undefined;
      const runBatch = async () => {
        const latestCatalog = queryClient.getQueryData<Character[]>(charactersQueryKey) ?? [];
        const deletedNames = new Set<string>();
        const { failed, succeeded } = await runBatchSequence(targets, async (target) => {
          const renamedMatch =
            identityResult &&
            ((target.id && identityResult.id === target.id) || identityResult.originalName === target.name);
          const latest = target.id ? latestCatalog.find((item) => item.id === target.id) : undefined;
          const deleteName = (renamedMatch ? identityResult.name : undefined) ?? latest?.name ?? target.name;
          const targetKey = target.id || `name:${deleteName}`;
          deletedCharacterKeysRef.current.add(targetKey);
          deletedCharacterKeysRef.current.add(`name:${target.name}`);
          deletedCharacterKeysRef.current.add(`name:${deleteName}`);
          await cancelAutoSaveRef.current(targetKey);
          try {
            await (target.id ? deleteCharacter(deleteName, target.id) : deleteCharacter(deleteName));
            deletedNames.add(target.name);
            deletedNames.add(deleteName);
          } catch (error) {
            if (target.id) {
              deletedCharacterKeysRef.current.delete(target.id);
            }
            deletedCharacterKeysRef.current.delete(`name:${target.name}`);
            deletedCharacterKeysRef.current.delete(`name:${deleteName}`);
            restoreAutoSaveRef.current(targetKey);
            throw error;
          }
        });
        if (succeeded.length > 0) {
          setSelectedName((current) => (deletedNames.has(current) ? "" : current));
          void queryClient.invalidateQueries({ queryKey: charactersQueryKey });
          void queryClient.invalidateQueries({ queryKey: ["knowledge", "instances"] });
          void queryClient.invalidateQueries({ queryKey: ["knowledge", "binding-names"] });
          queryClient.setQueryData<TemplateLaunchSession | null>([...templatesQueryKey, "session"], (current) => {
            if (!current) {
              return current;
            }
            const primaryCharacters = current.primaryCharacters?.filter((name) => !deletedNames.has(name));
            return {
              ...current,
              characterPromptMode:
                current.characterPromptMode === "compact" && !primaryCharacters?.length
                  ? undefined
                  : current.characterPromptMode,
              playerCharacter:
                current.playerCharacter && deletedNames.has(current.playerCharacter) ? "" : current.playerCharacter,
              primaryCharacters,
              selectedCharacters: current.selectedCharacters.filter((name) => !deletedNames.has(name)),
            };
          });
        }
        if (failed.length === 0) {
          showToast({
            kind: "success",
            title: t("common.batchDeleteComplete", { count: succeeded.length }),
          });
        } else if (succeeded.length === 0) {
          const firstError = failed[0]?.error;
          showToast({
            kind: "error",
            message: firstError instanceof Error ? firstError.message : t("character.error.deleteFallback"),
            title: t("common.deleteFailed"),
          });
        } else {
          showToast({
            kind: "error",
            message: t("common.batchDeletePartial", { failed: failed.length, succeeded: succeeded.length }),
            title: t("common.deleteFailed"),
          });
        }
        return succeeded.map((item) => item.id || `name:${item.name}`);
      };
      const batchPromise = runBatch();
      batchDeleteInFlightRef.current = batchPromise;
      try {
        return await batchPromise;
      } finally {
        if (batchDeleteInFlightRef.current === batchPromise) {
          batchDeleteInFlightRef.current = null;
        }
      }
    },
    [cancelAutoSaveRef, deletedCharacterKeysRef, queryClient, restoreAutoSaveRef, setSelectedName, showToast, t],
  );

  const batchExportCharacters = useCallback(
    async (targets: Character[]): Promise<void> => {
      if (targets.length === 0) {
        return;
      }
      const { failed, succeeded } = await runBatchSequence(targets, (target) => exportCharacter(target.name));
      if (failed.length === 0) {
        showToast({
          kind: "success",
          title: t("common.batchExportComplete", { count: succeeded.length }),
        });
      } else if (succeeded.length === 0) {
        const firstError = failed[0]?.error;
        showToast({
          kind: "error",
          message: firstError instanceof Error ? firstError.message : t("character.error.exportFallback"),
          title: t("common.exportFailed"),
        });
      } else {
        showToast({
          kind: "error",
          message: t("common.batchExportPartial", { failed: failed.length, succeeded: succeeded.length }),
          title: t("common.exportFailed"),
        });
      }
    },
    [showToast, t],
  );

  return {
    batchDeleteCharacters,
    batchExportCharacters,
    deleteMutation,
    exportMutation,
    identityMutation,
    importMutation,
    saveMutation,
    syncRenamedCharacterCaches,
  };
}
