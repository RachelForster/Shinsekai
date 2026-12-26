import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { backgroundsQueryKey, listBackgrounds } from "../../../entities/background/repository";
import type { Background } from "../../../entities/config/types";
import { suggestUniqueSpritePrefix } from "../../../shared/assets/spritePrefix";
import { useClosedDrafts, useClosedDraftSaving } from "../../../shared/hooks/useClosedDrafts";
import { useI18n } from "../../../shared/i18n";
import { useToast } from "../../../shared/ui";
import { useVisionAvailability } from "../../media-auto-label/useVisionAvailability";
import type { BackgroundPageContext, BackgroundSyncOptions, OpenBackground } from "../backgroundContext";
import {
  backgroundKey,
  backgroundText,
  createBackground,
  serializeBackgroundNonIdentity,
  upsertCatalogBackground,
} from "../backgroundUtils";
import { useBackgroundAutoSaveController } from "./useBackgroundAutoSaveController";
import { useBackgroundCatalogMutations } from "./useBackgroundCatalogMutations";
import { useBackgroundSectionBusy } from "./useBackgroundSectionBusy";

export type { BackgroundPageContext } from "../backgroundContext";

export function useBackgroundPageController(): BackgroundPageContext {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { t } = useI18n();
  const visionAvailable = useVisionAvailability();
  const backgroundsQuery = useQuery({ queryFn: listBackgrounds, queryKey: backgroundsQueryKey });
  const data = useMemo(() => backgroundsQuery.data ?? [], [backgroundsQuery.data]);
  const isLoading = backgroundsQuery.isLoading;
  const [selectedName, setSelectedName] = useState("");
  const [draft, setDraft] = useState<Background>(() => createBackground());
  const [draftSourceName, setDraftSourceName] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [pendingBackgroundDelete, setPendingBackgroundDelete] = useState<string | null>(null);
  const [nameError, setNameError] = useState("");
  const [spritePrefixError, setSpritePrefixError] = useState("");
  const [spritePrefixTouched, setSpritePrefixTouched] = useState(false);
  const [identitySavingField, setIdentitySavingField] = useState<"name" | "sprite_prefix" | null>(null);
  const [syncedBackgroundKey, setSyncedBackgroundKey] = useState("");
  const isCreatingRef = useRef(isCreating);
  isCreatingRef.current = isCreating;
  const deletedBackgroundKeysRef = useRef<Set<string>>(new Set());
  const cancelAutoSaveRef = useRef<(targetKey?: string) => Promise<void>>(() => Promise.resolve());
  const discardAutoSaveRef = useRef<(targetKey?: string) => Promise<void>>(() => Promise.resolve());
  const restoreAutoSaveRef = useRef<(targetKey?: string) => void>(() => {});
  const previousSelectedNameRef = useRef("");
  const activeBackgroundKeyRef = useRef("");
  const openCountRef = useRef(0);
  const closedDrafts = useClosedDrafts(backgroundKey, backgroundText);

  const inCreateMode = isCreating || data.length === 0;
  const existingPrefixes = useMemo(() => data.map((bg) => bg.sprite_prefix), [data]);

  const selected = useMemo(() => {
    if (isCreating) {
      return undefined;
    }
    if (selectedName) {
      return data.find((bg) => bg.name === selectedName);
    }
    return data[0];
  }, [data, isCreating, selectedName]);
  const currentBackgroundName = isCreating ? "" : selected?.name || selectedName;
  const openBackgroundNameRef = useRef(currentBackgroundName);
  openBackgroundNameRef.current = currentBackgroundName;
  const draftMatchesSelection = isCreating || !selected || draftSourceName === selected.name;
  const currentDraft = useMemo(() => {
    if (!draftMatchesSelection) {
      return selected!;
    }
    // Until the folder is edited by hand it follows the name and the list as they are now.
    return inCreateMode && !spritePrefixTouched
      ? { ...draft, sprite_prefix: suggestUniqueSpritePrefix(draft.name, existingPrefixes, "bg") }
      : draft;
  }, [draft, draftMatchesSelection, existingPrefixes, inCreateMode, selected, spritePrefixTouched]);
  const isSavedBackground = Boolean(
    !isCreating && (selected || (currentBackgroundName && data.some((bg) => bg.name === currentBackgroundName))),
  );

  useEffect(() => {
    if (!selected) {
      activeBackgroundKeyRef.current = "";
      setSyncedBackgroundKey("");
      return;
    }
    const selectedKey = backgroundKey(selected);
    if (selectedKey !== activeBackgroundKeyRef.current) {
      openCountRef.current += 1;
      activeBackgroundKeyRef.current = selectedKey;
      setSyncedBackgroundKey(selectedKey);
      setSelectedName(selected.name);
      setDraft(structuredClone(closedDrafts.take(selected)));
      setDraftSourceName(selected.name);
      setNameError("");
      setSpritePrefixError("");
      setSpritePrefixTouched(false);
    } else if (selected.id) {
      setDraft((current) => (current.id ? current : { ...current, id: selected.id }));
    }
  }, [closedDrafts, selected]);

  const selectedBackgroundKey = selected ? backgroundKey(selected) : "";
  const { beginSectionBusy, hasRunningWork, isSectionBusy, resumeRevision, setSectionBusy } = useBackgroundSectionBusy({
    activeBackgroundKeyRef,
    currentBackgroundName,
    discardAutoSaveRef,
    openBackgroundNameRef,
    selectedBackgroundKey,
  });

  const captureOpenBackground = useCallback(
    (): OpenBackground => ({ group: selected, openCount: openCountRef.current }),
    [selected],
  );

  const isBackgroundOpen = useCallback(({ group, openCount }: OpenBackground) => {
    const isSameGroup = Boolean(group && activeBackgroundKeyRef.current === (group.id || `name:${group.name}`));
    return isSameGroup || openCountRef.current === openCount;
  }, []);

  const invalidateBackgrounds = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: backgroundsQueryKey });
  }, [queryClient]);

  const refetchBackgrounds = useCallback(() => {
    void backgroundsQuery.refetch();
  }, [backgroundsQuery]);

  const syncSavedBackground = useCallback(
    (
      background: Background,
      patchDraftFromBackground: (current: Background, saved: Background) => Background,
      options?: BackgroundSyncOptions,
    ) => {
      const mode = options?.mode ?? "upsert";
      if (mode === "upsert") {
        queryClient.setQueryData<Background[]>(backgroundsQueryKey, (current = []) =>
          upsertCatalogBackground(current, background),
        );
      } else if (mode === "replace") {
        queryClient.setQueryData<Background[]>(backgroundsQueryKey, (current = []) =>
          current.map((item) => (item.name === background.name ? background : item)),
        );
      }
      if (options?.invalidate !== false) {
        void queryClient.invalidateQueries({ queryKey: backgroundsQueryKey });
      }
      // An upload may end after another group was opened or a new one was started: leave that draft alone.
      const isOpen =
        openBackgroundNameRef.current === background.name ||
        activeBackgroundKeyRef.current === (background.id || `name:${background.name}`);
      if (isOpen) {
        setDraft((current) => patchDraftFromBackground(current, background));
      } else {
        closedDrafts.amend(background, (current) => patchDraftFromBackground(current, background));
      }
    },
    [closedDrafts, queryClient],
  );

  const {
    batchDeleteBackgrounds,
    batchExportBackgrounds,
    deleteMutation,
    deletingNames,
    exportMutation,
    identityMutation,
    importMutation,
    saveMutation,
    savingNames,
  } = useBackgroundCatalogMutations({
    activeBackgroundKeyRef,
    cancelAutoSaveRef,
    closedDrafts,
    data,
    deletedBackgroundKeysRef,
    discardAutoSaveRef,
    isCreatingRef,
    openCountRef,
    queryClient,
    restoreAutoSaveRef,
    setDraft,
    setDraftSourceName,
    setIsCreating,
    setNameError,
    setSelectedName,
    setSpritePrefixError,
    setSpritePrefixTouched,
    setSyncedBackgroundKey,
  });

  const updateField = useCallback(
    <K extends keyof Background>(name: K, value: Background[K]) => {
      if (name === "sprite_prefix") {
        setSpritePrefixTouched(true);
        setSpritePrefixError("");
      }
      if (name === "name" && String(value).trim()) {
        setNameError("");
      }
      setDraft((current) => {
        const baseDraft = draftMatchesSelection ? current : structuredClone(currentDraft);
        return { ...baseDraft, [name]: value };
      });
      setDraftSourceName(currentBackgroundName);
    },
    [currentBackgroundName, currentDraft, draftMatchesSelection],
  );

  const patchActiveDraft = useCallback(
    (updater: (baseDraft: Background) => Background) => {
      setDraft((current) => updater(draftMatchesSelection ? current : currentDraft));
      setDraftSourceName(currentBackgroundName);
    },
    [currentBackgroundName, currentDraft, draftMatchesSelection],
  );

  const patchDraft = useCallback((updater: (current: Background) => Background) => {
    setDraft(updater);
  }, []);

  const isDraftSynced = Boolean(selected && syncedBackgroundKey === selectedBackgroundKey && draftMatchesSelection);
  const nameDirty = Boolean(!inCreateMode && isDraftSynced && currentDraft.name !== selected!.name);
  const spritePrefixDirty = Boolean(
    !inCreateMode && isDraftSynced && currentDraft.sprite_prefix !== selected!.sprite_prefix,
  );
  const isGroupChanging = (key: string, name: string) =>
    deletingNames.includes(name) ||
    savingNames.includes(name) ||
    (identityMutation.isPending && identityMutation.variables?.sourceKey === key);
  const isOpenGroupBusy = isSectionBusy || isGroupChanging(selectedBackgroundKey, currentBackgroundName);

  const {
    autoSave,
    buildBackgroundCreateInput,
    cancelIdentityField,
    confirmIdentityField,
    liveNameError,
    liveSpritePrefixError,
  } = useBackgroundAutoSaveController({
    activeBackgroundKeyRef,
    busyResumeRevision: resumeRevision,
    cancelAutoSaveRef,
    closedDrafts,
    currentDraft,
    data,
    deletedBackgroundKeysRef,
    discardAutoSaveRef,
    identityMutation,
    identitySavingField,
    inCreateMode,
    isCreatingRef,
    isDraftSynced,
    isOpenGroupBusy,
    nameDirty,
    nameError,
    pendingBackgroundDelete,
    queryClient,
    restoreAutoSaveRef,
    selected,
    selectedBackgroundKey,
    setDraft,
    setIdentitySavingField,
    setNameError,
    setSpritePrefixError,
    setSyncedBackgroundKey,
    spritePrefixDirty,
    spritePrefixError,
  });

  useClosedDraftSaving(closedDrafts, {
    isBusy: ({ name }, key) => hasRunningWork(key, name) || isGroupChanging(key, name),
    items: data,
    open: isDraftSynced ? { draft: currentDraft, isBusy: isOpenGroupBusy, key: selectedBackgroundKey } : null,
    save: (background, key) =>
      autoSave.saveClosed({
        currentKey: serializeBackgroundNonIdentity(background),
        payload: { background, originalName: background.name },
        resetKey: key,
      }),
  });

  const saveDraft = useCallback(() => {
    const input = buildBackgroundCreateInput();
    if (!input) {
      return;
    }
    saveMutation.mutate(input);
  }, [buildBackgroundCreateInput, saveMutation]);

  const saveBulkTags = useCallback(
    (field: "bg_tags" | "bgm_tags", nextTags: string) => {
      updateField(field, nextTags);
      if (selected && nextTags.trim() && !saveMutation.isPending) {
        saveMutation.mutate({
          background: {
            ...currentDraft,
            ...(selected.id ? { id: selected.id } : {}),
            [field]: nextTags,
            name: selected.name,
            sprite_prefix: selected.sprite_prefix,
          },
          originalName: selected.name,
        });
      }
    },
    [currentDraft, saveMutation, selected, updateField],
  );

  const selectBackground = useCallback(
    (name: string) => {
      autoSave.flush();
      openCountRef.current += 1;
      isCreatingRef.current = false;
      setIsCreating(false);
      setSpritePrefixTouched(false);
      setNameError("");
      setSpritePrefixError("");
      setSelectedName(name);
    },
    [autoSave],
  );

  const startCreatingBackground = useCallback(() => {
    autoSave.flush();
    openCountRef.current += 1;
    previousSelectedNameRef.current = currentBackgroundName || data[0]?.name || "";
    activeBackgroundKeyRef.current = "";
    isCreatingRef.current = true;
    setIsCreating(true);
    setSpritePrefixTouched(false);
    setSelectedName("");
    setDraft(createBackground(existingPrefixes));
    setDraftSourceName("");
    setNameError("");
    setSpritePrefixError("");
  }, [autoSave, currentBackgroundName, data, existingPrefixes]);

  const cancelCreatingBackground = useCallback(() => {
    openCountRef.current += 1;
    isCreatingRef.current = false;
    setIsCreating(false);
    if (!data.length) {
      return;
    }
    const targetName =
      (previousSelectedNameRef.current && data.some((item) => item.name === previousSelectedNameRef.current)
        ? previousSelectedNameRef.current
        : data[0]?.name) || "";
    activeBackgroundKeyRef.current = "";
    setSpritePrefixTouched(false);
    setNameError("");
    setSpritePrefixError("");
    setSelectedName(targetName);
  }, [data]);

  const exportCurrentBackground = useCallback(() => {
    if (!currentBackgroundName) {
      showToast({
        kind: "error",
        message: t("background.validation.nameRequired"),
        title: t("common.export"),
      });
      return;
    }
    exportMutation.mutate(currentBackgroundName);
  }, [currentBackgroundName, exportMutation, showToast, t]);

  const requestDeleteBackground = useCallback(() => {
    if (!currentBackgroundName) {
      showToast({
        kind: "error",
        message: t("background.error.deleteFallback"),
        title: t("common.deleteFailed"),
      });
      return;
    }
    setPendingBackgroundDelete(currentBackgroundName);
  }, [currentBackgroundName, showToast, t]);

  const cancelDeleteBackground = useCallback(() => {
    setPendingBackgroundDelete(null);
  }, []);

  const confirmDeleteBackground = useCallback(() => {
    if (!pendingBackgroundDelete) {
      return;
    }
    const targetName = pendingBackgroundDelete;
    setPendingBackgroundDelete(null);
    deleteMutation.mutate(targetName);
  }, [deleteMutation, pendingBackgroundDelete]);

  return {
    autoSaveError: autoSave.errorMessage,
    autoSavePhase: autoSave.phase,
    autoSaveRetry: autoSave.retry,
    batchDeleteBackgrounds,
    batchExportBackgrounds,
    cancelCreatingBackground,
    cancelDeleteBackground,
    cancelIdentityField,
    captureOpenBackground,
    confirmDeleteBackground,
    confirmIdentityField,
    currentBackgroundName,
    currentDraft,
    data,
    deletingNames,
    draftMatchesSelection,
    exportCurrentBackground,
    exportingName: exportMutation.isPending ? exportMutation.variables : null,
    exportPending: exportMutation.isPending,
    identityPending: identitySavingField !== null || identityMutation.isPending,
    identitySavingField,
    importBackgrounds: (paths, keepSelection) => importMutation.mutate({ keepSelection, paths }),
    importPending: importMutation.isPending,
    inCreateMode,
    invalidateBackgrounds,
    isBackgroundOpen,
    isCreating,
    isError: backgroundsQuery.isError,
    isLoading,
    isSavedBackground,
    latestBackground: closedDrafts.latest,
    liveNameError,
    liveSpritePrefixError,
    nameDirty,
    patchActiveDraft,
    patchDraft,
    pendingBackgroundDelete,
    queryError: backgroundsQuery.error,
    refetchBackgrounds,
    requestDeleteBackground,
    saveBulkTags,
    saveDraft,
    savePending: saveMutation.isPending,
    selected,
    selectedBackgroundKey,
    selectedName,
    beginSectionBusy,
    selectBackground,
    setNameError,
    setSectionBusy,
    spritePrefixDirty,
    startCreatingBackground,
    syncSavedBackground,
    updateField,
    visionAvailable,
  };
}
