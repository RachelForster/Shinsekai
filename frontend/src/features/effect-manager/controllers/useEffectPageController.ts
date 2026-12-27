import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { effectsQueryKey, listEffects } from "../../../entities/effect/repository";
import type { Effect } from "../../../entities/config/types";
import { isValidEffectStorageName } from "../../../shared/assets/spritePrefix";
import { useClosedDrafts, useClosedDraftSaving } from "../../../shared/hooks/useClosedDrafts";
import { useI18n } from "../../../shared/i18n";
import { useToast } from "../../../shared/ui";
import type { EffectJob, EffectPageContext, EnsureSavedOptions } from "../effectContext";
import {
  buildCreateEffectPayload,
  createEffect,
  effectKey,
  effectText,
  normalizeEffect,
  serializeEffectNonIdentity,
} from "../effectDraft";
import { useEffectAutoSaveController } from "./useEffectAutoSaveController";
import { useEffectCatalogMutations } from "./useEffectCatalogMutations";
import { useEffectSectionBusy } from "./useEffectSectionBusy";

export type { EffectPageContext, EnsureSavedOptions } from "../effectContext";

export function useEffectPageController(): EffectPageContext {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { t } = useI18n();
  const effectsQuery = useQuery({ queryFn: listEffects, queryKey: effectsQueryKey });
  const data = useMemo(() => (Array.isArray(effectsQuery.data) ? effectsQuery.data : []), [effectsQuery.data]);
  const isLoading = effectsQuery.isLoading;
  const [selectedName, setSelectedName] = useState("");
  const [draft, setDraft] = useState<Effect>(createEffect);
  const [isCreating, setIsCreating] = useState(false);
  const [pendingEffectDelete, setPendingEffectDelete] = useState<string | null>(null);
  const [nameError, setNameError] = useState("");
  const [syncedEffectKey, setSyncedEffectKey] = useState("");
  const isCreatingRef = useRef(isCreating);
  isCreatingRef.current = isCreating;
  const deletedEffectKeysRef = useRef<Set<string>>(new Set());
  const cancelAutoSaveRef = useRef<(targetKey?: string) => Promise<void>>(() => Promise.resolve());
  const discardAutoSaveRef = useRef<(targetKey?: string) => Promise<void>>(() => Promise.resolve());
  const restoreAutoSaveRef = useRef<(targetKey?: string) => void>(() => {});
  const previousSelectedNameRef = useRef("");
  const activeEffectKeyRef = useRef("");
  const openCountRef = useRef(0);
  const closedDrafts = useClosedDrafts(effectKey, effectText);

  const inCreateMode = isCreating || data.length === 0;

  const selected = useMemo(() => {
    if (isCreating) {
      return undefined;
    }
    if (selectedName) {
      // A refresh can bring a new name before the rename itself is answered.
      return (
        data.find((ef) => ef.name === selectedName) ?? data.find((ef) => effectKey(ef) === activeEffectKeyRef.current)
      );
    }
    return data[0];
  }, [data, isCreating, selectedName]);
  const currentEffectName = isCreating ? "" : selected?.name || selectedName;
  const openEffectNameRef = useRef(currentEffectName);
  openEffectNameRef.current = currentEffectName;

  // What an import must not take away.
  const newFormRef = useRef({ hasText: false });
  newFormRef.current.hasText = isCreating && Boolean(draft.name.trim() || draft.prompt_text?.trim());

  useEffect(() => {
    if (!selected) {
      activeEffectKeyRef.current = "";
      setSyncedEffectKey("");
      return;
    }
    const selectedKey = effectKey(selected);
    if (selectedKey !== activeEffectKeyRef.current) {
      activeEffectKeyRef.current = selectedKey;
      setSyncedEffectKey(selectedKey);
      setSelectedName(selected.name);
      setDraft(normalizeEffect(structuredClone(closedDrafts.take(selected))));
      setNameError("");
    } else {
      setSelectedName(selected.name);
      if (selected.id) {
        setDraft((current) => (current.id ? current : { ...current, id: selected.id }));
      }
    }
  }, [closedDrafts, selected]);

  // Whatever still runs when the page is left finds no scheme open.
  useEffect(
    () => () => {
      openCountRef.current += 1;
      activeEffectKeyRef.current = "";
      openEffectNameRef.current = "";
    },
    [],
  );

  const selectedEffectKey = selected ? effectKey(selected) : "";
  const { beginSectionBusy, beginSectionTurn, hasRunningWork, isSectionBusy, resumeRevision } = useEffectSectionBusy({
    activeEffectKeyRef,
    currentEffectName,
    discardAutoSaveRef,
    openEffectNameRef,
    selectedEffectKey,
  });

  const captureJob = useCallback(
    (): EffectJob => ({ draft, key: selectedEffectKey, name: currentEffectName }),
    [currentEffectName, draft, selectedEffectKey],
  );

  /** The scheme as the list has it now, unlike `data`, which is from when the page was last drawn. */
  const listedEffect = useCallback(
    (key: string) => queryClient.getQueryData<Effect[]>(effectsQueryKey)?.find((item) => effectKey(item) === key),
    [queryClient],
  );

  const nameNow = useCallback(
    ({ key, name }: Pick<EffectJob, "key" | "name">) => listedEffect(key)?.name ?? name,
    [listedEffect],
  );

  const versionsBefore = useCallback(
    ({ draft: started, key }: Pick<EffectJob, "draft" | "key">) => {
      const listed = listedEffect(key) ?? started;
      return { former: [started, listed], listed };
    },
    [listedEffect],
  );

  const invalidateEffects = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: effectsQueryKey });
  }, [queryClient]);

  const refetchEffects = useCallback(() => {
    void effectsQuery.refetch();
  }, [effectsQuery]);

  const syncSavedEffect = useCallback(
    (
      saved: Effect,
      patchDraftFromEffect: (current: Effect, saved: Effect) => Effect,
      options?: { invalidate?: boolean },
    ) => {
      // The scheme may have been renamed or deleted since the job was sent.
      const listed = listedEffect(effectKey(saved)) ?? listedEffect(`name:${saved.name}`);
      const effect = { ...saved, name: (listed ?? saved).name };
      queryClient.setQueryData<Effect[]>(effectsQueryKey, (current) =>
        current?.map((item) => (item === listed ? effect : item)),
      );
      if (options?.invalidate !== false) {
        void queryClient.invalidateQueries({ queryKey: effectsQueryKey });
      }
      // An upload may end after another scheme was opened or a new one was started: leave that draft alone.
      const isOpen =
        openEffectNameRef.current === effect.name ||
        activeEffectKeyRef.current === (effect.id || `name:${effect.name}`);
      if (isOpen) {
        setDraft((current) => patchDraftFromEffect(current, effect));
      } else {
        closedDrafts.amend(effect, (current) => patchDraftFromEffect(current, effect));
      }
    },
    [closedDrafts, listedEffect, queryClient],
  );

  const {
    batchDeleteEffects,
    batchExportEffects,
    deleteMutation,
    deletingNames,
    exportMutation,
    identityMutation,
    importMutation,
    saveMutation,
  } = useEffectCatalogMutations({
    activeEffectKeyRef,
    cancelAutoSaveRef,
    closedDrafts,
    data,
    deletedEffectKeysRef,
    discardAutoSaveRef,
    isCreatingRef,
    newFormRef,
    openCountRef,
    queryClient,
    restoreAutoSaveRef,
    setDraft,
    setIsCreating,
    setNameError,
    setSelectedName,
    setSyncedEffectKey,
  });

  const updateField = useCallback(
    <K extends keyof Effect>(name: K, value: Effect[K]) => {
      if (inCreateMode) {
        // The form that shows because there are no schemes would make way for the first one that comes, with its text.
        setIsCreating(true);
      }
      setDraft((current) => ({ ...current, [name]: value }));
      if (name === "name" && String(value).trim()) {
        setNameError("");
      }
    },
    [inCreateMode],
  );

  const patchDraft = useCallback((updater: (current: Effect) => Effect) => {
    setDraft(updater);
  }, []);

  const isDraftSynced = Boolean(selected && syncedEffectKey === selectedEffectKey);
  const nameDirty = Boolean(!inCreateMode && isDraftSynced && draft.name !== selected!.name);
  const isSchemeChanging = (key: string, name: string) =>
    deletingNames.includes(name) || (identityMutation.isPending && identityMutation.variables?.sourceKey === key);
  const isOpenSchemeBusy = isSectionBusy || isSchemeChanging(selectedEffectKey, currentEffectName);
  const { autoSave, cancelIdentityName, confirmIdentityName, liveNameError } = useEffectAutoSaveController({
    activeEffectKeyRef,
    busyResumeRevision: resumeRevision,
    cancelAutoSaveRef,
    closedDrafts,
    data,
    deletedEffectKeysRef,
    discardAutoSaveRef,
    draft,
    identityMutation,
    inCreateMode,
    isCreatingRef,
    isDraftSynced,
    isOpenSchemeBusy,
    nameDirty,
    nameError,
    pendingEffectDelete,
    queryClient,
    restoreAutoSaveRef,
    selected,
    selectedEffectKey,
    setDraft,
    setNameError,
    setSyncedEffectKey,
  });

  useClosedDraftSaving(closedDrafts, {
    getItems: () => queryClient.getQueryData<Effect[]>(effectsQueryKey) ?? [],
    isBusy: ({ name }, key) =>
      hasRunningWork(key, name) || isSchemeChanging(key, name) || deletedEffectKeysRef.current.has(key),
    items: data,
    open: isDraftSynced ? { change: setDraft, draft, isBusy: isOpenSchemeBusy, key: selectedEffectKey } : null,
    save: (effect, key) =>
      autoSave.saveClosed({
        currentKey: serializeEffectNonIdentity(effect),
        payload: { effect, originalName: effect.name },
        resetKey: key,
      }),
  });

  const validateCreateName = useCallback(
    (rawName: string): string | null => {
      const trimmed = rawName.trim();
      if (!trimmed) {
        return t("effect.validation.nameRequired");
      }
      if (!isValidEffectStorageName(trimmed)) {
        return t("identity.error.invalidEffectName");
      }
      if (data.some((item) => item.name.trim().toLowerCase() === trimmed.toLowerCase())) {
        return t("identity.error.duplicateName", { name: trimmed });
      }
      return null;
    },
    [data, t],
  );

  const saveDraft = useCallback(() => {
    const error = validateCreateName(draft.name);
    if (error) {
      setNameError(error);
      showToast({
        kind: "error",
        message: error === t("effect.validation.nameRequired") ? t("common.fixInvalidFields") : error,
        title: t("common.validationFailed"),
      });
      return;
    }
    saveMutation.mutate({
      effect: buildCreateEffectPayload(draft),
      originalName: undefined,
    });
  }, [draft, saveMutation, showToast, t, validateCreateName]);

  const ensureSavedForAction = useCallback(
    (onReady: () => void, options?: EnsureSavedOptions) => {
      if (!currentEffectName) {
        const error = validateCreateName(draft.name);
        if (error) {
          setNameError(error);
          if (options?.toastTitle) {
            showToast({
              kind: "error",
              message: error === t("effect.validation.nameRequired") ? t("common.fixInvalidFields") : error,
              title: options.toastTitle,
            });
          }
          return;
        }
        const openCount = openCountRef.current;
        saveMutation.mutate(
          {
            effect: buildCreateEffectPayload(draft),
            originalName: undefined,
          },
          { onSuccess: () => openCountRef.current === openCount && onReady() },
        );
        return;
      }
      if (options?.requireNonEmptyNameWhenSaved && !draft.name.trim()) {
        setNameError(t("effect.validation.nameRequired"));
        return;
      }
      onReady();
    },
    [currentEffectName, draft, saveMutation, showToast, t, validateCreateName],
  );

  const selectEffect = useCallback(
    (name: string) => {
      autoSave.flush();
      openCountRef.current += 1;
      isCreatingRef.current = false;
      setIsCreating(false);
      setNameError("");
      setSelectedName(name);
    },
    [autoSave],
  );

  const startCreatingEffect = useCallback(() => {
    autoSave.flush();
    openCountRef.current += 1;
    previousSelectedNameRef.current = currentEffectName || data[0]?.name || "";
    activeEffectKeyRef.current = "";
    isCreatingRef.current = true;
    setIsCreating(true);
    setSelectedName("");
    setDraft(createEffect());
    setNameError("");
  }, [autoSave, currentEffectName, data]);

  const cancelCreatingEffect = useCallback(() => {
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
    activeEffectKeyRef.current = "";
    setNameError("");
    setSelectedName(targetName);
  }, [data]);

  const exportCurrentEffect = useCallback(() => {
    if (!currentEffectName) {
      showToast({
        kind: "error",
        message: t("effect.validation.nameRequired"),
        title: t("common.export"),
      });
      return;
    }
    exportMutation.mutate(currentEffectName);
  }, [currentEffectName, exportMutation, showToast, t]);

  const requestDeleteEffect = useCallback(() => {
    if (!currentEffectName) {
      showToast({
        kind: "error",
        message: t("effect.error.deleteFallback"),
        title: t("common.deleteFailed"),
      });
      return;
    }
    setPendingEffectDelete(currentEffectName);
  }, [currentEffectName, showToast, t]);

  const cancelDeleteEffect = useCallback(() => {
    setPendingEffectDelete(null);
  }, []);

  const confirmDeleteEffect = useCallback(() => {
    if (!pendingEffectDelete) {
      return;
    }
    const target = data.find((item) => item.name === pendingEffectDelete);
    setPendingEffectDelete(null);
    deleteMutation.mutate({ id: target?.id, name: pendingEffectDelete });
  }, [data, deleteMutation, pendingEffectDelete]);

  return {
    autoSaveError: autoSave.errorMessage,
    autoSavePhase: autoSave.phase,
    autoSaveRetry: autoSave.retry,
    batchDeleteEffects,
    batchExportEffects,
    cancelCreatingEffect,
    cancelDeleteEffect,
    cancelIdentityName,
    captureJob,
    confirmDeleteEffect,
    confirmIdentityName,
    currentEffectName,
    data,
    deletingNames,
    draft,
    ensureSavedForAction,
    exportCurrentEffect,
    exportingName: exportMutation.isPending ? exportMutation.variables : null,
    exportPending: exportMutation.isPending,
    identityPending: identityMutation.isPending,
    importEffects: (paths, keepSelection) => importMutation.mutate({ keepSelection, paths }),
    importPending: importMutation.isPending,
    inCreateMode,
    invalidateEffects,
    isCreating,
    isError: effectsQuery.isError,
    isLoading,
    liveNameError,
    nameDirty,
    nameNow,
    patchDraft,
    pendingEffectDelete,
    queryError: effectsQuery.error,
    refetchEffects,
    requestDeleteEffect,
    saveDraft,
    savePending: saveMutation.isPending,
    selectedEffectKey,
    selectedName,
    selectEffect,
    beginSectionBusy,
    beginSectionTurn,
    startCreatingEffect,
    syncSavedEffect,
    updateField,
    versionsBefore,
  };
}
