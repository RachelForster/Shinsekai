import { useCallback, useMemo, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { useMutation, useMutationState, type QueryClient } from "@tanstack/react-query";

import type { Effect } from "../../../entities/config/types";
import {
  deleteEffect,
  effectsQueryKey,
  exportEffect,
  importEffects,
  saveEffect,
} from "../../../entities/effect/repository";
import type { ClosedDrafts } from "../../../shared/hooks/useClosedDrafts";
import { useI18n } from "../../../shared/i18n";
import { runBatchSequence, useBatchReport, useToast, type BatchRunControl } from "../../../shared/ui";
import { adoptEffectFiles, effectKey, mergeCreatedEffect, normalizeEffect, upsertCatalogEffect } from "../effectDraft";

const deleteEffectMutationKey = [...effectsQueryKey, "delete"];

type EffectDeletion = Pick<Effect, "id" | "name">;

interface EffectImportRequest {
  keepSelection?: () => boolean;
  paths: string[];
}

interface UseEffectCatalogMutationsOptions {
  activeEffectKeyRef: MutableRefObject<string>;
  cancelAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  closedDrafts: ClosedDrafts<Effect>;
  data: Effect[];
  deletedEffectKeysRef: MutableRefObject<Set<string>>;
  discardAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  isCreatingRef: MutableRefObject<boolean>;
  /** Whether something was typed in the form for a new scheme. */
  newFormRef: MutableRefObject<{ hasText: boolean }>;
  /** Goes up each time another scheme or a new form is opened. */
  openCountRef: MutableRefObject<number>;
  queryClient: QueryClient;
  restoreAutoSaveRef: MutableRefObject<(targetKey?: string) => void>;
  setDraft: Dispatch<SetStateAction<Effect>>;
  setIsCreating: Dispatch<SetStateAction<boolean>>;
  setNameError: Dispatch<SetStateAction<string>>;
  setSelectedName: Dispatch<SetStateAction<string>>;
  setSyncedEffectKey: Dispatch<SetStateAction<string>>;
}

export function useEffectCatalogMutations({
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
}: UseEffectCatalogMutationsOptions) {
  const { showToast } = useToast();
  const { t } = useI18n();
  const identityInFlightRef = useRef<Promise<{ id?: string; name: string; originalName: string } | undefined> | null>(
    null,
  );
  const reportBatch = useBatchReport();
  const batchDeleteInFlightRef = useRef<Promise<unknown> | null>(null);

  const saveMutation = useMutation({
    mutationFn: ({ effect, originalName }: { effect: Effect; originalName?: string }) =>
      saveEffect(effect, originalName),
    onMutate: () => ({ openCount: openCountRef.current }),
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("effect.error.saveFallback"),
        title: t("common.saveFailed"),
      });
    },
    onSuccess(effect, variables, startedAt) {
      const nextKey = effectKey(effect);
      deletedEffectKeysRef.current.delete(nextKey);
      deletedEffectKeysRef.current.delete(`name:${effect.name}`);
      queryClient.setQueryData<Effect[]>(effectsQueryKey, (current = []) =>
        upsertCatalogEffect(current, effect, variables.originalName),
      );
      queryClient.invalidateQueries({ queryKey: effectsQueryKey });
      showToast({ kind: "success", title: t("effect.toast.saved") });
      // A save may end after something else was opened: that stays open, with what was typed there.
      if (openCountRef.current !== startedAt.openCount) {
        return;
      }
      isCreatingRef.current = false;
      activeEffectKeyRef.current = nextKey;
      setSyncedEffectKey(nextKey);
      setIsCreating(false);
      setNameError("");
      setSelectedName(effect.name);
      setDraft((current) => mergeCreatedEffect(current, variables.effect, effect));
    },
  });

  const identityMutation = useMutation({
    mutationFn: async ({
      effect,
      originalName,
      sourceKey,
    }: {
      effect: Effect;
      originalName: string;
      sourceKey: string;
    }) => {
      if (batchDeleteInFlightRef.current) {
        await batchDeleteInFlightRef.current.catch(() => undefined);
      }
      await discardAutoSaveRef.current(sourceKey);
      // Only now, because the scheme may have been deleted while this was waiting.
      if (deletedEffectKeysRef.current.has(sourceKey) || deletedEffectKeysRef.current.has(`name:${originalName}`)) {
        return effect;
      }
      const request = saveEffect(effect, originalName);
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
    onMutate: () => ({ openCount: openCountRef.current }),
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("effect.error.saveFallback"),
        title: t("common.saveFailed"),
      });
    },
    onSuccess(effect, variables, startedAt) {
      if (
        deletedEffectKeysRef.current.has(variables.sourceKey) ||
        deletedEffectKeysRef.current.has(`name:${variables.originalName}`)
      ) {
        return;
      }
      const nextKey = effectKey(effect);
      // The new name may be the one of a scheme that was deleted before.
      deletedEffectKeysRef.current.delete(`name:${effect.name}`);
      queryClient.setQueryData<Effect[]>(effectsQueryKey, (current = []) =>
        upsertCatalogEffect(current, effect, variables.originalName),
      );
      queryClient.invalidateQueries({ queryKey: effectsQueryKey });
      // A scheme that was opened again since then shows the former name, although nobody typed it.
      const isReopened = openCountRef.current !== startedAt.openCount;
      const adoptRename = (current: Effect): Effect => {
        const isUntouched =
          current.name.trim() === variables.effect.name || (isReopened && current.name === variables.originalName);
        return {
          ...adoptEffectFiles(current, effect),
          ...(effect.id ? { id: effect.id } : {}),
          name: isUntouched ? effect.name : current.name,
        };
      };
      if (!isCreatingRef.current && activeEffectKeyRef.current === variables.sourceKey) {
        activeEffectKeyRef.current = nextKey;
        setSyncedEffectKey(nextKey);
        setNameError("");
        setSelectedName(effect.name);
        setDraft(adoptRename);
      } else {
        closedDrafts.amend(effect, adoptRename);
      }
      showToast({ kind: "success", title: t("effect.toast.saved") });
    },
  });

  const deleteMutation = useMutation({
    mutationKey: deleteEffectMutationKey,
    mutationFn: async (target: EffectDeletion) => {
      const targetName = target.name;
      const targetKey = effectKey(target);
      deletedEffectKeysRef.current.add(targetKey);
      deletedEffectKeysRef.current.add(`name:${targetName}`);
      await cancelAutoSaveRef.current(targetKey);
      const renamed = await identityInFlightRef.current;
      const names = [targetName, renamed?.originalName === targetName ? renamed.name : targetName];
      await deleteEffect(names[1]);
      return names;
    },
    onSuccess(deletedNames) {
      setSelectedName((current) => (deletedNames.includes(current) ? "" : current));
      queryClient.setQueryData<Effect[]>(effectsQueryKey, (current) =>
        current?.filter((item) => !deletedNames.includes(item.name)),
      );
      queryClient.invalidateQueries({ queryKey: effectsQueryKey });
      showToast({ kind: "success", title: t("effect.toast.deleted") });
    },
    onError(error, target) {
      for (const key of [effectKey(target), `name:${target.name}`]) {
        deletedEffectKeysRef.current.delete(key);
        restoreAutoSaveRef.current(key);
      }
      // The list may still have the name from before a rename that the delete was waiting for.
      void queryClient.invalidateQueries({ queryKey: effectsQueryKey });
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("effect.error.deleteFallback"),
        title: t("common.deleteFailed"),
      });
    },
  });

  const deletingKeys = useMutationState({
    filters: { mutationKey: deleteEffectMutationKey, status: "pending" },
    select: (mutation) => effectKey(mutation.state.variables as EffectDeletion),
  });
  // The names in the list, because a rename may still be answered while the scheme is being deleted.
  const deletingNames = useMemo(
    () => data.filter((item) => deletingKeys.includes(effectKey(item))).map((item) => item.name),
    [data, deletingKeys],
  );

  const importMutation = useMutation({
    mutationFn: ({ paths }: EffectImportRequest) => importEffects(paths),
    onSuccess(imported, { keepSelection }) {
      for (const item of imported) {
        if (item.id) {
          deletedEffectKeysRef.current.delete(item.id);
        }
        deletedEffectKeysRef.current.delete(`name:${item.name}`);
        closedDrafts.forget(item);
      }
      queryClient.setQueryData<Effect[]>(effectsQueryKey, (current = []) => [...current, ...imported]);
      queryClient.invalidateQueries({ queryKey: effectsQueryKey });
      const lastImported = imported[imported.length - 1];
      if (lastImported && !newFormRef.current.hasText && !keepSelection?.()) {
        const nextKey = lastImported.id || `name:${lastImported.name}`;
        openCountRef.current += 1;
        isCreatingRef.current = false;
        activeEffectKeyRef.current = nextKey;
        setSyncedEffectKey(nextKey);
        setIsCreating(false);
        setSelectedName(lastImported.name);
        setDraft(normalizeEffect(structuredClone(lastImported)));
      }
      showToast({ kind: "success", title: t("effect.toast.importComplete", { count: imported.length }) });
    },
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("effect.error.importFallback"),
        title: t("common.importFailed"),
      });
    },
  });

  const exportMutation = useMutation({
    mutationFn: (name: string) => exportEffect(name),
    onSuccess(path) {
      showToast({ kind: "success", message: path, title: t("effect.toast.exportComplete") });
    },
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("effect.error.exportFallback"),
        title: t("common.exportFailed"),
      });
    },
  });

  const batchDeleteEffects = useCallback(
    async (targets: Effect[], control?: BatchRunControl): Promise<string[]> => {
      if (targets.length === 0) {
        return [];
      }
      const identityResult = identityInFlightRef.current
        ? await identityInFlightRef.current.catch(() => undefined)
        : undefined;
      const runBatch = async () => {
        const latestCatalog = queryClient.getQueryData<Effect[]>(effectsQueryKey) ?? [];
        const deletedNames = new Set<string>();
        const result = await runBatchSequence(
          targets,
          async (target) => {
            const renamedMatch =
              identityResult &&
              ((target.id && identityResult.id === target.id) || identityResult.originalName === target.name);
            const latest = target.id ? latestCatalog.find((item) => item.id === target.id) : undefined;
            const deleteName = (renamedMatch ? identityResult.name : undefined) ?? latest?.name ?? target.name;
            const targetKey = target.id || `name:${deleteName}`;
            deletedEffectKeysRef.current.add(targetKey);
            deletedEffectKeysRef.current.add(`name:${target.name}`);
            deletedEffectKeysRef.current.add(`name:${deleteName}`);
            await cancelAutoSaveRef.current(targetKey);
            try {
              await deleteEffect(deleteName);
              deletedNames.add(target.name);
              deletedNames.add(deleteName);
            } catch (error) {
              if (target.id) {
                deletedEffectKeysRef.current.delete(target.id);
              }
              deletedEffectKeysRef.current.delete(`name:${target.name}`);
              deletedEffectKeysRef.current.delete(`name:${deleteName}`);
              restoreAutoSaveRef.current(targetKey);
              throw error;
            }
          },
          control,
        );
        const { succeeded } = result;
        if (succeeded.length > 0) {
          setSelectedName((current) => (deletedNames.has(current) ? "" : current));
          queryClient.setQueryData<Effect[]>(effectsQueryKey, (current) =>
            current?.filter((item) => !deletedNames.has(item.name)),
          );
        }
        // Also after a failed delete: the computer may have removed the entry before it met the error.
        void queryClient.invalidateQueries({ queryKey: effectsQueryKey });
        reportBatch(result, {
          action: "delete",
          fallback: t("effect.error.deleteFallback"),
          nameOf: (item) => item.name,
        });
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
    [cancelAutoSaveRef, deletedEffectKeysRef, queryClient, restoreAutoSaveRef, setSelectedName, reportBatch, t],
  );

  const batchExportEffects = useCallback(
    async (targets: Effect[], control?: BatchRunControl): Promise<string[]> => {
      if (targets.length === 0) {
        return [];
      }
      let path: string | undefined;
      const result = await runBatchSequence(
        targets,
        async (target, index) => {
          path = await exportEffect(target.name, { openFolder: index === targets.length - 1 });
        },
        control,
      );
      reportBatch(result, {
        action: "export",
        fallback: t("effect.error.exportFallback"),
        nameOf: (item) => item.name,
        path,
      });
      return result.succeeded.map((item) => item.id || `name:${item.name}`);
    },
    [reportBatch, t],
  );

  return {
    batchDeleteEffects,
    batchExportEffects,
    deleteMutation,
    deletingNames,
    exportMutation,
    identityMutation,
    importMutation,
    saveMutation,
  };
}
