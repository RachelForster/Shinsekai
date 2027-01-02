import type { Dispatch, SetStateAction } from "react";
import { useCallback } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  annotateCharacterVoiceReferences,
  deleteCharacterVoiceReferences,
  saveCharacter,
  smartPickCharacterVoiceReferences,
  updateCharacterVoiceReferences,
  uploadCharacterVoiceReferences,
} from "../../../entities/character/repository";
import type { Character } from "../../../entities/config/types";
import { useI18n } from "../../../shared/i18n";
import { formatPlatformError } from "../../../shared/platform/errors";
import type {
  TaskSnapshot,
  VoiceReferenceAnnotateResult,
  VoiceReferenceSmartPickResult,
  VoiceReferenceUpdateItem,
} from "../../../shared/platform/types";
import { useToast, withSectionBusy, type SectionBusyLease } from "../../../shared/ui";
import { requestCharacterRow } from "../characterCatalogCache";
import type { CharacterPageContext } from "../characterContext";
import { characterNameKey } from "../characterSelection";
import { characterWorkOf } from "../characterWork";
import { unsavedVoiceRows, type VoiceRefRowDraft } from "./voiceReferenceValidation";

export interface ScopedVoiceMutationTarget {
  sourceKey: string;
  wasCreating: boolean;
}

export interface UploadVoiceRefsVars extends ScopedVoiceMutationTarget {
  character: Character;
  originalName?: string;
  paths: string[];
  saveFirst: boolean;
}

export interface UpdateVoiceRefsVars extends ScopedVoiceMutationTarget {
  characterName: string;
  items: VoiceReferenceUpdateItem[];
  lease: SectionBusyLease;
}

export interface DeleteVoiceRefsVars extends ScopedVoiceMutationTarget {
  characterName: string;
  ids: string[];
}

export interface AnnotateVoiceRefsVars extends ScopedVoiceMutationTarget {
  characterName: string;
  ids?: string[];
  overwrite: boolean;
}

export interface SmartPickVoiceRefsVars extends ScopedVoiceMutationTarget {
  character: Character;
  folderPath: string;
  maxCount: number;
  originalName?: string;
  saveFirst: boolean;
}

export function useCharacterVoiceReferenceMutations(
  ctx: CharacterPageContext,
  {
    setActiveTask,
    setActiveTaskKind,
    setDraftEdits,
    setPendingDeleteIds,
    setSelectedIds,
    setSmartPickDialogOpen,
  }: {
    setActiveTask: Dispatch<SetStateAction<TaskSnapshot<unknown> | null>>;
    setActiveTaskKind: Dispatch<SetStateAction<"annotate" | "smart-pick" | null>>;
    setDraftEdits: Dispatch<SetStateAction<Record<string, VoiceRefRowDraft>>>;
    setPendingDeleteIds: Dispatch<SetStateAction<string[] | null>>;
    setSelectedIds: Dispatch<SetStateAction<Set<string>>>;
    setSmartPickDialogOpen: Dispatch<SetStateAction<boolean>>;
  },
) {
  const { showToast } = useToast();
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const changeRow = (name: string, request: () => Promise<Character>) =>
    requestCharacterRow(queryClient, characterNameKey({ name }), request);
  /** The same for a task, whose result holds more than the character. */
  const changeRowByTask = async <T extends { character: Character }>(name: string, run: () => Promise<T>) => {
    let result!: T;
    const character = await changeRow(name, async () => {
      result = await run();
      return result.character;
    });
    return { ...result, character };
  };

  const notifyError = useCallback(
    (error: unknown) => {
      showToast({
        kind: "error",
        message: formatPlatformError(error, t),
        title: t("character.voiceRefs.errorTitle"),
      });
    },
    [showToast, t],
  );

  const syncVoiceReferences = useCallback(
    (saved: Character, sourceKey: string, wasCreating: boolean) => {
      ctx.replaceCharacterInCache(saved);
      ctx.invalidateCharacters();
      if (ctx.isSelectionActive(sourceKey, wasCreating)) {
        ctx.patchDraft((current) => ({
          ...current,
          voice_references: saved.voice_references ?? [],
        }));
      }
    },
    [ctx],
  );

  const applySavedCharacterResult = useCallback(
    (saved: Character, variables: ScopedVoiceMutationTarget & { character: Character; saveFirst: boolean }) => {
      if (variables.saveFirst) {
        ctx.applyUploadedCharacter(saved, {
          saveFirst: true,
          sent: variables.character,
          sourceKey: variables.sourceKey,
        });
        return;
      }
      syncVoiceReferences(saved, variables.sourceKey, variables.wasCreating);
    },
    [ctx, syncVoiceReferences],
  );

  const uploadMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "character-voice-references", {
      mutationFn: async ({ character, originalName, paths, saveFirst }: UploadVoiceRefsVars) => {
        const targetChar = saveFirst ? await saveCharacter(character, originalName) : character;
        return changeRow(targetChar.name, () => uploadCharacterVoiceReferences({ name: targetChar.name, paths }));
      },
      onError: notifyError,
      onSuccess(saved, variables) {
        const prevCount = variables.character.voice_references?.length ?? 0;
        const addedCount = Math.max(0, (saved.voice_references?.length ?? 0) - prevCount);
        applySavedCharacterResult(saved, variables);
        showToast({
          kind: "success",
          title: t("character.voiceRefs.toastUploaded", { count: addedCount || variables.paths.length }),
        });
      },
    }),
  );

  const updateMutation = useMutation({
    // One after the other: rows can be left again while a save from before that is still running.
    scope: { id: "character-voice-reference-rows" },
    mutationFn: async ({ characterName, items, lease }: UpdateVoiceRefsVars) => {
      await lease.settled;
      return changeRow(characterName, () => updateCharacterVoiceReferences({ name: characterName, items }));
    },
    onError: notifyError,
    onSettled: (_saved, _error, { lease }) => lease.release(),
    onSuccess(saved, variables) {
      const { voiceRows } = characterWorkOf(queryClient);
      const leftRows = voiceRows.get(variables.sourceKey);
      if (leftRows) {
        voiceRows.set(variables.sourceKey, unsavedVoiceRows(saved.voice_references ?? [], leftRows));
      }
      if (ctx.isSelectionActive(variables.sourceKey, variables.wasCreating)) {
        const updatedIds = new Set(variables.items.map((item) => item.id));
        setDraftEdits((current) => {
          const next = { ...current };
          for (const id of updatedIds) delete next[id];
          return next;
        });
      }
      syncVoiceReferences(saved, variables.sourceKey, variables.wasCreating);
      showToast({ kind: "success", title: t("character.voiceRefs.toastSaved") });
    },
  });

  const deleteMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "character-voice-references", {
      mutationFn: ({ characterName, ids }: DeleteVoiceRefsVars) =>
        changeRow(characterName, () => deleteCharacterVoiceReferences({ name: characterName, ids })),
      onError: notifyError,
      onSuccess(saved, variables) {
        if (ctx.isSelectionActive(variables.sourceKey, variables.wasCreating)) {
          setPendingDeleteIds(null);
          setSelectedIds((current) => {
            const next = new Set(current);
            for (const id of variables.ids) next.delete(id);
            return next;
          });
        }
        syncVoiceReferences(saved, variables.sourceKey, variables.wasCreating);
        showToast({
          kind: "success",
          title: t("character.voiceRefs.toastDeleted", { count: variables.ids.length }),
        });
      },
    }),
  );

  const annotateMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "character-voice-references", {
      mutationFn: ({ characterName, ids, overwrite, sourceKey, wasCreating }: AnnotateVoiceRefsVars) =>
        changeRowByTask(characterName, () =>
          annotateCharacterVoiceReferences(
            { name: characterName, ids, overwrite },
            {
              onTaskUpdate: (task) => {
                if (ctx.isSelectionActive(sourceKey, wasCreating)) {
                  setActiveTaskKind("annotate");
                  setActiveTask(task as TaskSnapshot<unknown>);
                }
              },
            },
          ),
        ),
      onError: notifyError,
      onSuccess(result: VoiceReferenceAnnotateResult, variables) {
        if (ctx.isSelectionActive(variables.sourceKey, variables.wasCreating)) {
          setDraftEdits({});
        }
        syncVoiceReferences(result.character, variables.sourceKey, variables.wasCreating);
        showToast({
          kind: result.failedCount || result.llmFallbackWarning ? "info" : "success",
          message: result.llmFallbackWarning
            ? t("character.voiceRefs.llmFallbackNotice", { warning: result.llmFallbackWarning })
            : undefined,
          title: t("character.voiceRefs.toastAnnotated", {
            annotated: result.annotatedCount,
            failed: result.failedCount,
            skipped: result.skippedCount,
          }),
        });
      },
    }),
  );

  const smartPickMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "character-voice-references", {
      mutationFn: async ({
        character,
        folderPath,
        maxCount,
        originalName,
        saveFirst,
        sourceKey,
        wasCreating,
      }: SmartPickVoiceRefsVars) => {
        const targetChar = saveFirst ? await saveCharacter(character, originalName) : character;
        return changeRowByTask(targetChar.name, () =>
          smartPickCharacterVoiceReferences(
            { name: targetChar.name, folderPath, maxCount },
            {
              onTaskUpdate: (task) => {
                if (ctx.isSelectionActive(sourceKey, wasCreating)) {
                  setActiveTaskKind("smart-pick");
                  setActiveTask(task as TaskSnapshot<unknown>);
                }
              },
            },
          ),
        );
      },
      onError: notifyError,
      onSuccess(result: VoiceReferenceSmartPickResult, variables) {
        if (ctx.isSelectionActive(variables.sourceKey, variables.wasCreating)) {
          setSmartPickDialogOpen(false);
        }
        applySavedCharacterResult(result.character, variables);
        showToast({
          kind: result.llmFallbackWarning ? "info" : "success",
          message: result.llmFallbackWarning
            ? t("character.voiceRefs.llmFallbackNotice", { warning: result.llmFallbackWarning })
            : undefined,
          title: t("character.voiceRefs.toastPicked", {
            buckets: result.emotionBuckets.join(", ") || "-",
            count: result.pickedCount,
          }),
        });
      },
    }),
  );

  return {
    annotateMutation,
    deleteMutation,
    smartPickMutation,
    updateMutation,
    uploadMutation,
  };
}
