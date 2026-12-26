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
  restartRunningList,
  serializeBackgroundNonIdentity,
} from "../backgroundUtils";
import { useBackgroundAutoSaveController } from "./useBackgroundAutoSaveController";
import { useBackgroundCatalogMutations } from "./useBackgroundCatalogMutations";
import { useBackgroundJobs } from "./useBackgroundJobs";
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
      // A refresh can bring a new name before the rename itself is answered.
      return (
        data.find((bg) => bg.name === selectedName) ??
        data.find((bg) => backgroundKey(bg) === activeBackgroundKeyRef.current)
      );
    }
    return data[0];
  }, [data, isCreating, selectedName]);
  const currentBackgroundName = isCreating ? "" : selected?.name || selectedName;
  const openBackgroundNameRef = useRef(currentBackgroundName);
  openBackgroundNameRef.current = currentBackgroundName;
  const draftMatchesSelection =
    isCreating || !selected || draftSourceName === selected.name || syncedBackgroundKey === backgroundKey(selected);
  const currentDraft = useMemo(() => {
    if (!draftMatchesSelection) {
      return selected!;
    }
    // Until the folder is edited by hand it follows the name and the list as they are now.
    return inCreateMode && !spritePrefixTouched
      ? { ...draft, sprite_prefix: suggestUniqueSpritePrefix(draft.name, existingPrefixes, "bg") }
      : draft;
  }, [draft, draftMatchesSelection, existingPrefixes, inCreateMode, selected, spritePrefixTouched]);
  const newFormRef = useRef({ hasText: false });
  newFormRef.current.hasText =
    isCreating && Boolean(draft.name.trim() || draft.bg_tags || draft.bgm_tags || spritePrefixTouched);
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
    } else {
      setSelectedName(selected.name);
      if (selected.id) {
        setDraft((current) => (current.id ? current : { ...current, id: selected.id }));
      }
    }
  }, [closedDrafts, selected]);

  // Whatever still runs when the page is left finds no group open.
  useEffect(
    () => () => {
      openCountRef.current += 1;
      activeBackgroundKeyRef.current = "";
      openBackgroundNameRef.current = "";
    },
    [],
  );

  const selectedBackgroundKey = selected ? backgroundKey(selected) : "";
  const { beginSectionBusy, beginSectionTurn, hasRunningWork, isSectionBusy, resumeRevision, setSectionBusy } =
    useBackgroundSectionBusy({
      activeBackgroundKeyRef,
      currentBackgroundName,
      discardAutoSaveRef,
      openBackgroundNameRef,
      selectedBackgroundKey,
    });

  const { captureJob, listedBackground, nameNow, versionsBefore } = useBackgroundJobs({
    currentBackgroundName,
    currentDraft,
    queryClient,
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
      saved: Background,
      patchDraftFromBackground: (current: Background, saved: Background) => Background,
      options?: BackgroundSyncOptions,
    ) => {
      // The group may have been renamed or deleted since the job was sent.
      const listed = listedBackground(backgroundKey(saved)) ?? listedBackground(`name:${saved.name}`);
      const background = listed ? { ...saved, name: listed.name, sprite_prefix: listed.sprite_prefix } : saved;
      if (listed && options?.mode !== "none") {
        queryClient.setQueryData<Background[]>(backgroundsQueryKey, (current = []) =>
          current.map((item) => (item === listed ? background : item)),
        );
      }
      if (options?.invalidate === false) {
        restartRunningList(queryClient);
      } else {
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
    [closedDrafts, listedBackground, queryClient],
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
    newFormRef,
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
    spritePrefixTouched,
  });

  const updateField = useCallback(
    <K extends keyof Background>(name: K, value: Background[K]) => {
      if (inCreateMode) {
        // The form that shows because there are no groups would make way for the first one that comes, with its text.
        setIsCreating(true);
      }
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
    [currentBackgroundName, currentDraft, draftMatchesSelection, inCreateMode],
  );

  const patchActiveDraft = useCallback(
    (updater: (baseDraft: Background) => Background) => {
      setDraft((current) => updater(draftMatchesSelection ? current : currentDraft));
      setDraftSourceName(currentBackgroundName);
    },
    [currentBackgroundName, currentDraft, draftMatchesSelection],
  );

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
  // Tags do not fit the files of a group whose files are changing.
  const canSaveBulkTags =
    !hasRunningWork(selectedBackgroundKey, currentBackgroundName) &&
    !deletingNames.includes(currentBackgroundName) &&
    !identityMutation.isPending &&
    !saveMutation.isPending;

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
    getItems: () => queryClient.getQueryData<Background[]>(backgroundsQueryKey) ?? [],
    isBusy: ({ name }, key) =>
      hasRunningWork(key, name) || isGroupChanging(key, name) || deletedBackgroundKeysRef.current.has(key),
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
      // Otherwise the automatic save sends them once the other work is done.
      if (selected && nextTags.trim() && canSaveBulkTags) {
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
    [canSaveBulkTags, currentDraft, saveMutation, selected, updateField],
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
    const target = data.find((item) => item.name === pendingBackgroundDelete);
    setPendingBackgroundDelete(null);
    deleteMutation.mutate({ id: target?.id, name: pendingBackgroundDelete });
  }, [data, deleteMutation, pendingBackgroundDelete]);

  return {
    autoSaveError: autoSave.errorMessage,
    autoSavePhase: autoSave.phase,
    autoSaveRetry: autoSave.retry,
    batchDeleteBackgrounds,
    batchExportBackgrounds,
    cancelCreatingBackground,
    cancelDeleteBackground,
    cancelIdentityField,
    captureJob,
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
    listedBackground,
    liveNameError,
    liveSpritePrefixError,
    nameDirty,
    nameNow,
    patchActiveDraft,
    patchDraft: setDraft,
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
    beginSectionTurn,
    selectBackground,
    setNameError,
    setSectionBusy,
    spritePrefixDirty,
    startCreatingBackground,
    syncSavedBackground,
    updateField,
    versionsBefore,
    visionAvailable,
  };
}
