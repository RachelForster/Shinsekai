import { useCallback, useEffect, useMemo, useState, type FocusEvent } from "react";
import { useMutation } from "@tanstack/react-query";

import {
  annotateCharacterVoiceReferences,
  cancelCharacterVoiceReferenceTask,
  deleteCharacterVoiceReferences,
  saveCharacter,
  smartPickCharacterVoiceReferences,
  updateCharacterVoiceReferences,
  uploadCharacterVoiceReferences,
} from "../../../entities/character/repository";
import type { Character, VoiceReference } from "../../../entities/config/types";
import { useI18n } from "../../../shared/i18n";
import { formatPlatformError } from "../../../shared/platform/errors";
import type {
  TaskSnapshot,
  VoiceReferenceAnnotateResult,
  VoiceReferenceSmartPickResult,
  VoiceReferenceUpdateItem,
} from "../../../shared/platform/types";
import { useToast, withSectionBusy } from "../../../shared/ui";
import type { CharacterPageContext } from "../characterContext";
import {
  VOICE_LANG_CODES,
  VOICE_REF_EXTENSIONS,
  cleanTriggerTagInput,
  collectDirtyVoiceRefItems,
  computeVoiceRefTagErrors,
  rowDraftFromSaved,
  type VoiceRefRowDraft,
} from "./voiceReferenceValidation";

export { VOICE_LANG_CODES, VOICE_REF_EXTENSIONS, cleanTriggerTagInput, type VoiceRefRowDraft };

export function useCharacterVoiceReferencesController(ctx: CharacterPageContext) {
  const { showToast } = useToast();
  const { t } = useI18n();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [draftEdits, setDraftEdits] = useState<Record<string, VoiceRefRowDraft>>({});
  const [uploadPickerOpen, setUploadPickerOpen] = useState(false);
  const [smartPickDialogOpen, setSmartPickDialogOpen] = useState(false);
  const [smartPickFolderPath, setSmartPickFolderPath] = useState("");
  const [smartPickMaxCount, setSmartPickMaxCount] = useState(8);
  const [pendingDeleteIds, setPendingDeleteIds] = useState<string[] | null>(null);
  const [activeTask, setActiveTask] = useState<TaskSnapshot<unknown> | null>(null);
  const [activeTaskKind, setActiveTaskKind] = useState<"annotate" | "smart-pick" | null>(null);

  const voiceReferences = useMemo(() => ctx.draft.voice_references ?? [], [ctx.draft.voice_references]);

  useEffect(() => {
    setSelectedIds(new Set());
    setDraftEdits({});
    setUploadPickerOpen(false);
    setSmartPickDialogOpen(false);
    setPendingDeleteIds(null);
    setActiveTask(null);
    setActiveTaskKind(null);
  }, [ctx.selectedCharacterKey]);

  useEffect(() => {
    const validIds = new Set(voiceReferences.map((item) => item.id));
    setSelectedIds((current) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of current) {
        if (validIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : current;
    });
    setDraftEdits((current) => {
      let changed = false;
      const next: Record<string, VoiceRefRowDraft> = {};
      for (const [id, value] of Object.entries(current)) {
        if (validIds.has(id)) {
          next[id] = value;
        } else {
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [voiceReferences]);

  const syncVoiceReferences = useCallback(
    (saved: Character) => {
      ctx.replaceCharacterInCache(saved);
      ctx.invalidateCharacters();
      ctx.patchDraft((current) => ({
        ...current,
        voice_references: saved.voice_references ?? [],
      }));
    },
    [ctx],
  );

  const rowDraftFor = useCallback(
    (ref: VoiceReference): VoiceRefRowDraft => draftEdits[ref.id] ?? rowDraftFromSaved(ref),
    [draftEdits],
  );

  const tagErrors = useMemo(
    () =>
      computeVoiceRefTagErrors(voiceReferences, draftEdits, {
        duplicate: (tag) => t("character.voiceRefs.triggerTagDuplicate", { tag }),
        invalid: t("character.voiceRefs.triggerTagInvalid"),
      }),
    [draftEdits, t, voiceReferences],
  );

  const dirtyItems = useMemo<VoiceReferenceUpdateItem[]>(
    () => collectDirtyVoiceRefItems(voiceReferences, draftEdits),
    [draftEdits, voiceReferences],
  );

  const uploadMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "character-voice-references", {
      mutationFn: async ({
        character,
        originalName,
        paths,
        saveFirst,
      }: {
        character: Character;
        originalName?: string;
        paths: string[];
        saveFirst: boolean;
      }) => {
        const targetChar = saveFirst ? await saveCharacter(character, originalName) : character;
        return uploadCharacterVoiceReferences({ name: targetChar.name, paths });
      },
      onError(error) {
        showToast({
          kind: "error",
          message: formatPlatformError(error, t),
          title: t("character.voiceRefs.errorTitle"),
        });
      },
      onSuccess(saved, variables) {
        const addedCount = Math.max(0, (saved.voice_references?.length ?? 0) - voiceReferences.length);
        if (variables.saveFirst) {
          ctx.applyUploadedCharacter(saved, {
            originalName: variables.originalName,
            saveFirst: true,
          });
        } else {
          syncVoiceReferences(saved);
        }
        showToast({
          kind: "success",
          title: t("character.voiceRefs.toastUploaded", { count: addedCount || variables.paths.length }),
        });
      },
    }),
  );

  const updateMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "character-voice-references", {
      mutationFn: (items: VoiceReferenceUpdateItem[]) =>
        updateCharacterVoiceReferences({ name: ctx.currentCharacterName, items }),
      onError(error) {
        showToast({
          kind: "error",
          message: formatPlatformError(error, t),
          title: t("character.voiceRefs.errorTitle"),
        });
      },
      onSuccess(saved, items) {
        const updatedIds = new Set(items.map((item) => item.id));
        setDraftEdits((current) => {
          const next = { ...current };
          for (const id of updatedIds) {
            delete next[id];
          }
          return next;
        });
        syncVoiceReferences(saved);
        showToast({ kind: "success", title: t("character.voiceRefs.toastSaved") });
      },
    }),
  );

  const deleteMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "character-voice-references", {
      mutationFn: (ids: string[]) => deleteCharacterVoiceReferences({ name: ctx.currentCharacterName, ids }),
      onError(error) {
        showToast({
          kind: "error",
          message: formatPlatformError(error, t),
          title: t("character.voiceRefs.errorTitle"),
        });
      },
      onSuccess(saved, ids) {
        setPendingDeleteIds(null);
        setSelectedIds((current) => {
          const next = new Set(current);
          for (const id of ids) next.delete(id);
          return next;
        });
        syncVoiceReferences(saved);
        showToast({
          kind: "success",
          title: t("character.voiceRefs.toastDeleted", { count: ids.length }),
        });
      },
    }),
  );

  const annotateMutation = useMutation(
    withSectionBusy(ctx.beginSectionBusy, "character-voice-references", {
      mutationFn: ({ ids, overwrite }: { ids?: string[]; overwrite: boolean }) =>
        annotateCharacterVoiceReferences(
          { name: ctx.currentCharacterName, ids, overwrite },
          { onTaskUpdate: (task) => setActiveTask(task as TaskSnapshot<unknown>) },
        ),
      onError(error) {
        showToast({
          kind: "error",
          message: formatPlatformError(error, t),
          title: t("character.voiceRefs.errorTitle"),
        });
      },
      onSuccess(result: VoiceReferenceAnnotateResult) {
        setDraftEdits({});
        syncVoiceReferences(result.character);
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
      }: {
        character: Character;
        folderPath: string;
        maxCount: number;
        originalName?: string;
        saveFirst: boolean;
      }) => {
        const targetChar = saveFirst ? await saveCharacter(character, originalName) : character;
        return smartPickCharacterVoiceReferences(
          { name: targetChar.name, folderPath, maxCount },
          { onTaskUpdate: (task) => setActiveTask(task as TaskSnapshot<unknown>) },
        );
      },
      onError(error) {
        showToast({
          kind: "error",
          message: formatPlatformError(error, t),
          title: t("character.voiceRefs.errorTitle"),
        });
      },
      onSuccess(result: VoiceReferenceSmartPickResult, variables) {
        setSmartPickDialogOpen(false);
        if (variables.saveFirst) {
          ctx.applyUploadedCharacter(result.character, {
            originalName: variables.originalName,
            saveFirst: true,
          });
        } else {
          syncVoiceReferences(result.character);
        }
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

  const handleUploadPaths = useCallback(
    (paths: string[]) => {
      if (!paths.length || ctx.voiceReferenceReadOnly) return;
      if (!ctx.isSavedCharacter || !ctx.selected) {
        const input = ctx.buildCharacterCreateInput();
        if (!input) return;
        uploadMutation.mutate({ ...input, paths, saveFirst: true });
        return;
      }
      uploadMutation.mutate({ character: ctx.draft, paths, saveFirst: false });
    },
    [ctx, uploadMutation],
  );

  const handleUpdateField = useCallback((ref: VoiceReference, field: keyof VoiceRefRowDraft, value: string) => {
    setDraftEdits((current) => {
      const base = current[ref.id] ?? rowDraftFromSaved(ref);
      return {
        ...current,
        [ref.id]: { ...base, [field]: value },
      };
    });
  }, []);

  const saveAllDirty = useCallback(() => {
    const validDirty = dirtyItems.filter((item) => !tagErrors[item.id]);
    if (!validDirty.length || ctx.voiceReferenceReadOnly || !ctx.isSavedCharacter) return;
    updateMutation.mutate(validDirty);
  }, [ctx.isSavedCharacter, ctx.voiceReferenceReadOnly, dirtyItems, tagErrors, updateMutation]);

  const handleRowBlur = useCallback(
    (refId: string, event: FocusEvent<HTMLElement>) => {
      const nextFocused = event.relatedTarget as HTMLElement | null;
      if (nextFocused && event.currentTarget.contains(nextFocused)) return;
      if (nextFocused?.closest("[data-voice-refs-save]")) return;
      const item = dirtyItems.find((entry) => entry.id === refId);
      if (
        !item ||
        tagErrors[refId] ||
        updateMutation.isPending ||
        ctx.voiceReferenceReadOnly ||
        !ctx.isSavedCharacter
      ) {
        return;
      }
      updateMutation.mutate([item]);
    },
    [ctx.isSavedCharacter, ctx.voiceReferenceReadOnly, dirtyItems, tagErrors, updateMutation],
  );

  const handleSmartAnnotate = useCallback(() => {
    if (!ctx.isSavedCharacter || !voiceReferences.length || ctx.voiceReferenceReadOnly) return;
    const selectedList = voiceReferences.filter((item) => selectedIds.has(item.id)).map((item) => item.id);
    if (selectedList.length > 0) {
      setActiveTaskKind("annotate");
      annotateMutation.mutate({ ids: selectedList, overwrite: true });
      return;
    }
    const hasMissing = voiceReferences.some(
      (item) => !item.emotion.trim() || !item.trigger_tag.trim() || !item.text.trim() || !item.lang.trim(),
    );
    setActiveTaskKind("annotate");
    annotateMutation.mutate({ overwrite: !hasMissing });
  }, [annotateMutation, ctx.isSavedCharacter, ctx.voiceReferenceReadOnly, selectedIds, voiceReferences]);

  const handleConfirmSmartPick = useCallback(() => {
    const folderPath = smartPickFolderPath.trim();
    if (!folderPath || ctx.voiceReferenceReadOnly) return;
    const maxCount = Math.max(1, Math.min(20, Math.round(Number(smartPickMaxCount) || 8)));
    if (!ctx.isSavedCharacter || !ctx.selected) {
      const input = ctx.buildCharacterCreateInput();
      if (!input) return;
      setActiveTaskKind("smart-pick");
      smartPickMutation.mutate({ ...input, folderPath, maxCount, saveFirst: true });
      return;
    }
    setActiveTaskKind("smart-pick");
    smartPickMutation.mutate({ character: ctx.draft, folderPath, maxCount, saveFirst: false });
  }, [ctx, smartPickFolderPath, smartPickMaxCount, smartPickMutation]);

  const toggleSelect = useCallback((id: string, checked: boolean) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(
    (checked: boolean) => {
      setSelectedIds(checked ? new Set(voiceReferences.map((item) => item.id)) : new Set());
    },
    [voiceReferences],
  );

  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

  const cancelActiveTask = useCallback(() => {
    if (activeTask?.id) {
      void cancelCharacterVoiceReferenceTask(activeTask.id);
    }
  }, [activeTask?.id]);

  const dismissActiveTask = useCallback(() => {
    setActiveTask(null);
    setActiveTaskKind(null);
  }, []);

  const allSelected = voiceReferences.length > 0 && selectedIds.size === voiceReferences.length;
  const someSelected = selectedIds.size > 0 && !allSelected;
  const taskBusy = annotateMutation.isPending || smartPickMutation.isPending;
  const mutating = uploadMutation.isPending || updateMutation.isPending || deleteMutation.isPending || taskBusy;

  return {
    activeTask,
    activeTaskKind,
    allSelected,
    annotatePending: annotateMutation.isPending,
    cancelActiveTask,
    clearSelection,
    deletePending: deleteMutation.isPending,
    dirtyCount: dirtyItems.length,
    dismissActiveTask,
    handleConfirmSmartPick,
    handleRowBlur,
    handleSmartAnnotate,
    handleUpdateField,
    handleUploadPaths,
    hasTagErrors: Object.keys(tagErrors).length > 0,
    mutating,
    pendingDeleteIds,
    requestDeleteBatch: () => {
      if (selectedIds.size > 0) setPendingDeleteIds([...selectedIds]);
    },
    requestDeleteSingle: (id: string) => setPendingDeleteIds([id]),
    cancelDelete: () => setPendingDeleteIds(null),
    confirmDelete: () => {
      if (pendingDeleteIds?.length) deleteMutation.mutate(pendingDeleteIds);
    },
    rowDraftFor,
    saveAllDirty,
    selectedIds,
    setSmartPickDialogOpen,
    setSmartPickFolderPath,
    setSmartPickMaxCount,
    setUploadPickerOpen,
    smartPickDialogOpen,
    smartPickFolderPath,
    smartPickMaxCount,
    smartPickPending: smartPickMutation.isPending,
    someSelected,
    tagErrors,
    taskBusy,
    toggleSelect,
    toggleSelectAll,
    updatePending: updateMutation.isPending,
    uploadPending: uploadMutation.isPending,
    uploadPickerOpen,
    voiceReferences,
  };
}
