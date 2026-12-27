import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { cancelCharacterVoiceReferenceTask } from "../../../entities/character/repository";
import type { VoiceReference } from "../../../entities/config/types";
import { useI18n } from "../../../shared/i18n";
import type { TaskSnapshot, VoiceReferenceUpdateItem } from "../../../shared/platform/types";
import { findCatalogCharacter } from "../characterCatalogCache";
import type { CharacterPageContext } from "../characterContext";
import { characterNameKey } from "../characterSelection";
import { characterWorkOf } from "../characterWork";
import { useCharacterVoiceReferenceMutations } from "./useCharacterVoiceReferenceMutations";
import {
  VOICE_LANG_CODES,
  VOICE_REF_EXTENSIONS,
  cleanTriggerTagInput,
  collectDirtyVoiceRefItems,
  computeVoiceRefTagErrors,
  rowDraftFromSaved,
  unsavedVoiceRows,
  type VoiceRefRowDraft,
} from "./voiceReferenceValidation";

export { VOICE_LANG_CODES, VOICE_REF_EXTENSIONS, cleanTriggerTagInput, type VoiceRefRowDraft };

export function useCharacterVoiceReferencesController(ctx: CharacterPageContext) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { voiceRows } = characterWorkOf(queryClient);
  // A character that has received its id since was left under its name.
  const formerKey = ctx.selected ? characterNameKey(ctx.selected) : "";
  const leftRows = () => voiceRows.get(ctx.selectedCharacterKey) ?? voiceRows.get(formerKey) ?? {};
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [draftEdits, setDraftEdits] = useState<Record<string, VoiceRefRowDraft>>(leftRows);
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
    setDraftEdits(leftRows());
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
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : current;
    });
    // Only the rows that are exactly as they are saved: a space at the end may be the start of the next word.
    setDraftEdits((current) => {
      const savedRows = new Map(voiceReferences.map((ref) => [ref.id, JSON.stringify(rowDraftFromSaved(ref))]));
      return Object.fromEntries(
        Object.entries(current).filter(([id, row]) => savedRows.get(id) !== JSON.stringify(row)),
      );
    });
  }, [voiceReferences]);

  const rowDraftFor = useCallback(
    (ref: VoiceReference): VoiceRefRowDraft => draftEdits[ref.id] ?? rowDraftFromSaved(ref),
    [draftEdits],
  );

  const tagErrors = useMemo(
    () =>
      computeVoiceRefTagErrors(voiceReferences, draftEdits, {
        duplicate: (tag) => t("character.voiceRefs.triggerTagDuplicate", { tag }),
        invalid: t("character.voiceRefs.triggerTagInvalid"),
        reserved: (tag) => t("character.voiceRefs.triggerTagReserved", { tag }),
      }),
    [draftEdits, t, voiceReferences],
  );

  const dirtyItems = useMemo<VoiceReferenceUpdateItem[]>(
    () => collectDirtyVoiceRefItems(voiceReferences, draftEdits),
    [draftEdits, voiceReferences],
  );

  const { annotateMutation, deleteMutation, smartPickMutation, updateMutation, uploadMutation } =
    useCharacterVoiceReferenceMutations(ctx, {
      setActiveTask,
      setActiveTaskKind,
      setDraftEdits,
      setPendingDeleteIds,
      setSelectedIds,
      setSmartPickDialogOpen,
    });

  const handleUploadPaths = useCallback(
    (paths: string[]) => {
      if (!paths.length || ctx.voiceReferenceReadOnly) return;
      const sourceKey = ctx.selectedCharacterKey;
      const wasCreating = ctx.isCreating;
      if (!ctx.isSavedCharacter || !ctx.selected) {
        const input = ctx.buildCharacterCreateInput();
        if (!input) return;
        uploadMutation.mutate({ ...input, paths, saveFirst: true, sourceKey, wasCreating });
        return;
      }
      uploadMutation.mutate({ character: ctx.draft, paths, saveFirst: false, sourceKey, wasCreating });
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

  const saveRows = (items: VoiceReferenceUpdateItem[]) =>
    updateMutation.mutate({
      characterName: ctx.currentCharacterName,
      items,
      // Counted at once, for the character the rows belong to: a moment later another one may be open.
      lease: ctx.beginSectionBusy("character-voice-references", ctx.selectedCharacterKey),
      sourceKey: ctx.selectedCharacterKey,
      wasCreating: ctx.isCreating,
    });

  const saveAllDirty = () => {
    const validDirty = dirtyItems.filter((item) => !tagErrors[item.id]);
    if (!validDirty.length || ctx.voiceReferenceReadOnly || !ctx.isSavedCharacter) return;
    saveRows(validDirty);
  };

  // A row is saved when it loses the focus. The Android back button takes the rows away without that. What the server
  // does not have yet is kept for the next time the character is opened.
  const saveLeftRowsRef = useRef(() => {});
  useEffect(() => {
    saveLeftRowsRef.current = () => {
      voiceRows.delete(formerKey);
      voiceRows.delete(ctx.selectedCharacterKey);
      if (!findCatalogCharacter(queryClient, ctx.selectedCharacterKey)) {
        return;
      }
      voiceRows.set(ctx.selectedCharacterKey, unsavedVoiceRows(voiceReferences, draftEdits));
      const sent = updateMutation.isPending ? JSON.stringify(updateMutation.variables.items) : "";
      if (sent !== JSON.stringify(dirtyItems.filter((item) => !tagErrors[item.id]))) {
        saveAllDirty();
      }
    };
  });
  useEffect(() => () => saveLeftRowsRef.current(), [ctx.selectedCharacterKey]);

  const handleRowBlur = (refId: string, event: FocusEvent<HTMLElement>) => {
    const nextFocused = event.relatedTarget as HTMLElement | null;
    if (nextFocused && event.currentTarget.contains(nextFocused)) return;
    if (nextFocused?.closest("[data-voice-refs-save]")) return;
    const item = dirtyItems.find((entry) => entry.id === refId);
    if (!item || tagErrors[refId] || updateMutation.isPending || ctx.voiceReferenceReadOnly || !ctx.isSavedCharacter) {
      return;
    }
    saveRows([item]);
  };

  const handleSmartAnnotate = useCallback(() => {
    if (!ctx.isSavedCharacter || !voiceReferences.length || ctx.voiceReferenceReadOnly) return;
    const sourceKey = ctx.selectedCharacterKey;
    const wasCreating = ctx.isCreating;
    const characterName = ctx.currentCharacterName;
    const selectedList = voiceReferences.filter((item) => selectedIds.has(item.id)).map((item) => item.id);
    if (selectedList.length > 0) {
      setActiveTaskKind("annotate");
      annotateMutation.mutate({ characterName, ids: selectedList, overwrite: true, sourceKey, wasCreating });
      return;
    }
    const hasMissing = voiceReferences.some(
      (item) => !item.emotion.trim() || !item.trigger_tag.trim() || !item.text.trim() || !item.lang.trim(),
    );
    setActiveTaskKind("annotate");
    annotateMutation.mutate({ characterName, overwrite: !hasMissing, sourceKey, wasCreating });
  }, [
    annotateMutation,
    ctx.currentCharacterName,
    ctx.isCreating,
    ctx.isSavedCharacter,
    ctx.selectedCharacterKey,
    ctx.voiceReferenceReadOnly,
    selectedIds,
    voiceReferences,
  ]);

  const handleConfirmSmartPick = useCallback(() => {
    const folderPath = smartPickFolderPath.trim();
    if (!folderPath || ctx.voiceReferenceReadOnly) return;
    const maxCount = Math.max(1, Math.min(20, Math.round(Number(smartPickMaxCount) || 8)));
    const sourceKey = ctx.selectedCharacterKey;
    const wasCreating = ctx.isCreating;
    if (!ctx.isSavedCharacter || !ctx.selected) {
      const input = ctx.buildCharacterCreateInput();
      if (!input) return;
      setActiveTaskKind("smart-pick");
      smartPickMutation.mutate({ ...input, folderPath, maxCount, saveFirst: true, sourceKey, wasCreating });
      return;
    }
    setActiveTaskKind("smart-pick");
    smartPickMutation.mutate({ character: ctx.draft, folderPath, maxCount, saveFirst: false, sourceKey, wasCreating });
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
      if (pendingDeleteIds?.length) {
        deleteMutation.mutate({
          characterName: ctx.currentCharacterName,
          ids: pendingDeleteIds,
          sourceKey: ctx.selectedCharacterKey,
          wasCreating: ctx.isCreating,
        });
      }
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
