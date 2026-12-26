import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { configQueryKey, getAppConfig } from "../../../entities/config/repository";
import { charactersQueryKey, listCharacters } from "../../../entities/character/repository";
import type { Character } from "../../../entities/config/types";
import { suggestUniqueSpritePrefix } from "../../../shared/assets/spritePrefix";
import { useI18n } from "../../../shared/i18n";
import { useSectionBusyRegistry, useToast } from "../../../shared/ui";
import { useVisionAvailability } from "../../media-auto-label/useVisionAvailability";
import type { CharacterImportGuide, CharacterPageContext } from "../characterContext";
import { createCharacter, isSelfPersonaCharacter } from "../characterEditorUtils";
import { characterKey, characterNameKey, previousCharacter } from "../characterSelection";
import { useCharacterAiSyncController } from "./useCharacterAiSyncController";
import type { CharacterSavePayload } from "./useCharacterAutoSave";
import { useCharacterBusyLeases } from "./useCharacterBusyLeases";
import { useCharacterCatalogMutations } from "./useCharacterCatalogMutations";
import { useCharacterDraftSync } from "./useCharacterDraftSync";
import { useCharacterIdentityAndAutoSave } from "./useCharacterIdentityAndAutoSave";
import { useCharacterReplySync } from "./useCharacterReplySync";
import { useSelfPersonaReset } from "./useSelfPersonaReset";
import { useUnsavedCharacterEdits } from "./useUnsavedCharacterEdits";

export type { CharacterPageContext } from "../characterContext";

export function useCharacterPageController(): CharacterPageContext {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { t } = useI18n();
  const visionAvailable = useVisionAvailability();
  const charactersQuery = useQuery({ queryFn: listCharacters, queryKey: charactersQueryKey });
  const configQuery = useQuery({ queryFn: getAppConfig, queryKey: configQueryKey });
  const data = charactersQuery.data ?? [];
  const isLoading = charactersQuery.isLoading;
  const voiceReferenceReadOnly = configQuery.data?.api_config?.tts_provider === "kaggle-gpt-sovits";

  const [selectedName, setSelectedName] = useState("");
  const [draft, setDraft] = useState<Character>(() => createCharacter());
  const [isCreating, setIsCreating] = useState(false);
  const [createFormCount, setCreateFormCount] = useState(0);
  const [deleteTarget, setPendingDelete] = useState<Pick<Character, "name" | "id"> | null>(null);
  const pendingDelete = deleteTarget?.name ?? null;
  const [spriteGenerationOpen, setSpriteGenerationOpen] = useState(false);
  const [spritePrefixTouched, setSpritePrefixTouched] = useState(false);
  const [spritePrefixError, setSpritePrefixError] = useState("");
  const [identitySavingField, setIdentitySavingField] = useState<"name" | "sprite_prefix" | null>(null);
  const [nameError, setNameError] = useState("");
  const [pronunciationText, setPronunciationText] = useState("");
  const [importGuide, setImportGuide] = useState<CharacterImportGuide | null>(null);

  const generationReturnRef = useRef<{ element: HTMLElement | null; scrollTop: number } | null>(null);
  const previousSelectedNameRef = useRef("");
  const activeCharacterKeyRef = useRef("");
  const isCreatingRef = useRef(isCreating);
  isCreatingRef.current = isCreating;
  const deletedCharacterKeysRef = useRef<Set<string>>(new Set());
  const cancelAutoSaveRef = useRef<(targetKey?: string) => Promise<void>>(() => Promise.resolve());
  const discardAutoSaveRef = useRef<(targetKey?: string) => Promise<void>>(() => Promise.resolve());
  const restoreAutoSaveRef = useRef<(targetKey?: string) => void>(() => {});
  const saveClosedCharacterRef = useRef<(key: string, payload: CharacterSavePayload) => void>(() => undefined);
  const autoSavePausedRef = useRef(false);
  const identityPendingRef = useRef(false);
  const identityMutationEpochRef = useRef(0);

  useEffect(() => {
    if (spriteGenerationOpen || !generationReturnRef.current) return;
    const saved = generationReturnRef.current;
    generationReturnRef.current = null;
    const frame = requestAnimationFrame(() => {
      if (saved.element) saved.element.scrollTop = saved.scrollTop;
      document.querySelector<HTMLElement>("[data-sprite-generation-trigger]")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [spriteGenerationOpen]);

  const inCreateMode = isCreating || data.length === 0;
  const inCreateModeRef = useRef(inCreateMode);
  inCreateModeRef.current = inCreateMode;
  const existingPrefixes = useMemo(() => data.map((character) => character.sprite_prefix), [data]);

  // The open character may get another name from somewhere else, such as a rename from before the page was left.
  const openRowRef = useRef<Character | undefined>(undefined);
  const openRow = openRowRef.current;
  if (openRow?.id && openRow.name === selectedName && !data.some((character) => character.name === selectedName)) {
    const renamedRow = data.find((character) => character.id === openRow.id);
    if (renamedRow) {
      setSelectedName(renamedRow.name);
    }
  }
  const selected = useMemo(() => {
    if (isCreating) {
      return undefined;
    }
    if (selectedName) {
      return data.find((character) => character.name === selectedName);
    }
    return previousCharacter(data);
  }, [data, isCreating, selectedName]);
  openRowRef.current = selected;
  const currentCharacterName = isCreating ? "" : selected?.name || selectedName;
  const isSavedCharacter = Boolean(
    !isCreating &&
    (selected || (currentCharacterName && data.some((character) => character.name === currentCharacterName))),
  );

  const createFormKey = `new:${createFormCount}`;
  const createFormKeyRef = useRef(createFormKey);
  createFormKeyRef.current = createFormKey;
  const openNameKey = selected ? characterNameKey(selected) : "";
  const openNameKeyRef = useRef(openNameKey);
  openNameKeyRef.current = openNameKey;
  const selectedCharacterKey = selected ? characterKey(selected) : inCreateMode ? createFormKey : "";
  const selectedCharacterKeyRef = useRef(selectedCharacterKey);
  selectedCharacterKeyRef.current = selectedCharacterKey;

  const clearIdentityErrors = useCallback(() => {
    setNameError("");
    setSpritePrefixError("");
    setSpritePrefixTouched(false);
  }, []);

  const busyRegistry = useSectionBusyRegistry({ onBeforeBusy: () => discardAutoSaveRef.current() });
  const { busyCount, resumeRevision, setSectionBusy } = busyRegistry;
  const { beginCharacterJob, beginSectionBusy, busyHere, whenJobsEnd, whenSavesEnd } = useCharacterBusyLeases(
    busyRegistry,
    queryClient,
    selectedCharacterKey,
    openNameKey,
  );
  const unsavedEdits = useUnsavedCharacterEdits({ queryClient, saveClosedCharacterRef, whenJobsEnd });

  const { loadDraft, markUnconfirmedRow, setSyncedCharacterKey, syncedCharacterKey, trackSave } = useCharacterDraftSync(
    {
      activeCharacterKeyRef,
      autoSavePausedRef,
      clearIdentityErrors,
      draft,
      pronunciationText,
      queryClient,
      selected,
      setDraft,
      setPronunciationText,
      setSelectedName,
      unsavedEdits,
    },
  );

  const invalidateCharacters = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: charactersQueryKey });
  }, [queryClient]);

  const { aiActionPending, isSelectionActive, pendingAiActionsRef, syncGeneratedSetting, tryBeginAiAction } =
    useCharacterAiSyncController({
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
    });

  const {
    applyCreatedCharacter,
    applyGeneratedSprites,
    applyResetCharacter,
    applyUploadedCharacter,
    replaceCharacterInCache,
    syncModelStateCharacter,
    updateCharacterInCache,
    upsertCharacterInCache,
  } = useCharacterReplySync({
    isCreatingRef,
    isSelectionActive,
    loadDraft,
    queryClient,
    setDraft,
    setIsCreating,
    setSelectedName,
    unsavedEdits,
  });

  const openImportedCharacter = useCallback((name: string, sourceKey: string) => {
    if (sourceKey !== selectedCharacterKeyRef.current && sourceKey !== openNameKeyRef.current) {
      return;
    }
    isCreatingRef.current = false;
    setIsCreating(false);
    setSelectedName(name);
  }, []);

  const catalog = useCharacterCatalogMutations({
    activeCharacterKeyRef,
    applyCreatedCharacter,
    beginCharacterJob,
    cancelAutoSaveRef,
    deletedCharacterKeysRef,
    discardAutoSaveRef,
    identityMutationEpochRef,
    identityPendingRef,
    isCreatingRef,
    onCardImportGuide: setImportGuide,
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
  });

  const selfPersonaReset = useSelfPersonaReset({
    beginSectionBusy,
    busy: busyCount > 0,
    discardAutoSaveRef,
    onReset: (character, formerName) => {
      applyResetCharacter(character, formerName);
      catalog.syncRenamedCharacterCaches(formerName, character.name);
    },
    selected,
    whenSavesEnd,
  });

  const handleSpriteGenerationImported = useCallback(
    (character: Character, replacedIndex?: number | number[]) => {
      applyGeneratedSprites(character, replacedIndex);
      showToast({
        kind: "success",
        title: t(replacedIndex === undefined ? "spriteGeneration.saved" : "spriteGeneration.replaced"),
      });
    },
    [applyGeneratedSprites, showToast, t],
  );

  const openSpriteGeneration = useCallback(() => {
    setImportGuide(null);
    const element = document.querySelector<HTMLElement>(".content-outlet");
    generationReturnRef.current = { element, scrollTop: element?.scrollTop ?? 0 };
    setSpriteGenerationOpen(true);
  }, []);

  const updateField = useCallback(
    <K extends keyof Character>(name: K, value: Character[K]) => {
      if (name === "sprite_prefix") {
        setSpritePrefixTouched(true);
        setSpritePrefixError("");
      }
      if (name === "name" && String(value).trim()) {
        setNameError("");
      }
      setDraft((current) => {
        const next = { ...current, [name]: value };
        if (name === "name" && inCreateMode && !spritePrefixTouched) {
          next.sprite_prefix = suggestUniqueSpritePrefix(String(value), existingPrefixes, "char");
        }
        return next;
      });
    },
    [existingPrefixes, inCreateMode, spritePrefixTouched],
  );

  const isDraftSynced = Boolean(selected && syncedCharacterKey === selectedCharacterKey);
  const selectedIsPersona = isSelfPersonaCharacter(selected);
  const nameDirty = Boolean(!inCreateMode && isDraftSynced && draft.name !== selected!.name);
  const spritePrefixDirty = Boolean(!inCreateMode && isDraftSynced && draft.sprite_prefix !== selected!.sprite_prefix);

  const identityPending = identitySavingField !== null || catalog.identityMutation.isPending;

  const {
    autoSave,
    buildCharacterCreateInput,
    cancelIdentityField,
    cancelPendingRenameText,
    confirmIdentityField,
    confirmRenameKeepText,
    confirmRenameReplaceText,
    liveNameError,
    liveSpritePrefixError,
    pendingRenameText,
  } = useCharacterIdentityAndAutoSave({
    activeCharacterKeyRef,
    aiActionPending,
    autoSavePausedRef,
    beginCharacterJob,
    busyResumeRevision: resumeRevision,
    busySectionsCount: busyHere,
    cancelAutoSaveRef,
    data,
    deletedCharacterKeysRef,
    deletePending: catalog.deleteMutation.isPending,
    discardAutoSaveRef,
    draft,
    identityMutation: catalog.identityMutation,
    identityMutationEpochRef,
    identityPendingRef,
    identitySavingField,
    inCreateMode,
    isCreatingRef,
    isDraftSynced,
    selectedIsPersona,
    nameDirty,
    nameError,
    pendingAiActionsRef,
    pendingDelete,
    pronunciationText,
    queryClient,
    restoreAutoSaveRef,
    saveClosedCharacterRef,
    savePending: catalog.saveMutation.isPending,
    selected,
    selectedCharacterKey,
    setDraft,
    setIdentitySavingField,
    setNameError,
    setSpritePrefixError,
    setSyncedCharacterKey,
    spriteGenerationOpen,
    spritePrefixDirty,
    spritePrefixError,
    trackSave,
    upsertCharacterInCache,
  });

  const saveDraft = useCallback(() => {
    const input = buildCharacterCreateInput();
    if (!input) {
      return;
    }
    catalog.saveMutation.mutate({ character: input.character, sourceKey: selectedCharacterKey });
  }, [buildCharacterCreateInput, catalog.saveMutation, selectedCharacterKey]);

  const selectExistingCharacter = useCallback(
    (name: string) => {
      autoSave.flush();
      setImportGuide((current) => (current?.characterName === name ? current : null));
      isCreatingRef.current = false;
      setIsCreating(false);
      clearIdentityErrors();
      setSelectedName(name);
    },
    [autoSave, clearIdentityErrors],
  );

  const startCreatingCharacter = useCallback(() => {
    autoSave.flush();
    setImportGuide(null);
    previousSelectedNameRef.current = currentCharacterName || data[0]?.name || "";
    activeCharacterKeyRef.current = "";
    isCreatingRef.current = true;
    setIsCreating(true);
    setCreateFormCount((current) => current + 1);
    setSelectedName("");
    setDraft(createCharacter(existingPrefixes));
    setPronunciationText("");
    clearIdentityErrors();
  }, [autoSave, clearIdentityErrors, currentCharacterName, data, existingPrefixes]);

  const cancelCreatingCharacter = useCallback(() => {
    if (!data.length) {
      return;
    }
    const targetName =
      (previousSelectedNameRef.current && data.some((item) => item.name === previousSelectedNameRef.current)
        ? previousSelectedNameRef.current
        : data[0]?.name) || "";
    activeCharacterKeyRef.current = "";
    isCreatingRef.current = false;
    setIsCreating(false);
    clearIdentityErrors();
    setSelectedName(targetName);
  }, [clearIdentityErrors, data]);

  const exportCurrentCharacter = useCallback(() => {
    if (!currentCharacterName) {
      showToast({
        kind: "error",
        message: t("character.validation.nameRequired"),
        title: t("common.export"),
      });
      return;
    }
    catalog.exportMutation.mutate(currentCharacterName);
  }, [catalog.exportMutation, currentCharacterName, showToast, t]);

  const requestCharacterDelete = useCallback(() => {
    if (!currentCharacterName) {
      showToast({
        kind: "error",
        message: t("character.validation.nameRequired"),
        title: t("common.delete"),
      });
      return;
    }
    setPendingDelete({ name: currentCharacterName, id: selected?.id ?? draft.id });
  }, [currentCharacterName, selected?.id, draft.id, showToast, t]);

  const cancelDeleteCharacter = useCallback(() => {
    setPendingDelete(null);
  }, []);

  const confirmDeleteCharacter = useCallback(() => {
    if (deleteTarget) {
      catalog.deleteMutation.mutate(deleteTarget);
    }
  }, [catalog.deleteMutation, deleteTarget]);

  return {
    aiActionPending,
    applyUploadedCharacter,
    autoSaveError: autoSave.errorMessage,
    autoSavePhase: autoSave.phase,
    autoSaveRetry: autoSave.retry,
    batchDeleteCharacters: catalog.batchDeleteCharacters,
    batchExportCharacters: catalog.batchExportCharacters,
    buildCharacterCreateInput,
    cancelCreatingCharacter,
    cancelDeleteCharacter,
    cancelIdentityField,
    cancelPendingRenameText,
    closeSpriteGeneration: () => setSpriteGenerationOpen(false),
    confirmDeleteCharacter,
    confirmIdentityField,
    confirmRenameKeepText,
    confirmRenameReplaceText,
    currentCharacterName,
    data,
    draft,
    exportCurrentCharacter,
    exportPending: catalog.exportMutation.isPending,
    handleSpriteGenerationImported,
    dismissImportGuide: () => setImportGuide(null),
    importGuide,
    identityPending,
    identitySavingField,
    importCharacters: (items: string[], options?: { open: boolean }) =>
      catalog.importMutation.mutate({ items, sourceKey: options?.open === false ? null : selectedCharacterKey }),
    importPending: catalog.importMutation.isPending,
    inCreateMode,
    invalidateCharacters,
    isCreating,
    isLoading,
    isSavedCharacter,
    isSelectionActive,
    liveNameError,
    liveSpritePrefixError,
    loadError: charactersQuery.error,
    nameDirty,
    openSpriteGeneration,
    patchDraft: setDraft,
    pendingDelete,
    pendingRenameText,
    pronunciationText,
    reloadCharacters: () => void charactersQuery.refetch(),
    replaceCharacterInCache,
    requestCharacterDelete,
    saveDraft,
    savePending: catalog.saveMutation.isPending,
    selected,
    selectedCharacterKey,
    selectedName,
    selfPersonaReset,
    beginSectionBusy,
    selectExistingCharacter,
    setNameError,
    setPronunciationText,
    setSectionBusy,
    spriteGenerationOpen,
    spritePrefixDirty,
    startCreatingCharacter,
    syncGeneratedSetting,
    syncModelStateCharacter,
    tryBeginAiAction,
    updateCharacterInCache,
    updateField,
    visionAvailable,
    voiceReferenceReadOnly,
    whenSavesEnd,
  };
}
