import { useCallback, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { useMutation, useMutationState, type QueryClient } from "@tanstack/react-query";

import {
  backgroundsQueryKey,
  deleteBackground,
  exportBackground,
  importBackgrounds,
  saveBackground,
} from "../../../entities/background/repository";
import type { Background } from "../../../entities/config/types";
import type { ClosedDrafts } from "../../../shared/hooks/useClosedDrafts";
import { useI18n } from "../../../shared/i18n";
import { runBatchSequence, useBatchReport, useToast, type BatchRunControl } from "../../../shared/ui";
import { mergeSavedBackground, upsertCatalogBackground } from "../backgroundUtils";

const deleteBackgroundMutationKey = [...backgroundsQueryKey, "delete"];
const saveBackgroundMutationKey = [...backgroundsQueryKey, "save"];

interface BackgroundSaveRequest {
  background: Background;
  /** The name a saved group has on disk; none when a new group is created. */
  originalName?: string;
}

interface BackgroundImportRequest {
  keepSelection?: () => boolean;
  paths: string[];
}

interface UseBackgroundCatalogMutationsOptions {
  activeBackgroundKeyRef: MutableRefObject<string>;
  cancelAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  closedDrafts: ClosedDrafts<Background>;
  data: Background[];
  deletedBackgroundKeysRef: MutableRefObject<Set<string>>;
  discardAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  isCreatingRef: MutableRefObject<boolean>;
  /** Goes up each time another group or a new form is opened. */
  openCountRef: MutableRefObject<number>;
  queryClient: QueryClient;
  restoreAutoSaveRef: MutableRefObject<(targetKey?: string) => void>;
  setDraft: Dispatch<SetStateAction<Background>>;
  setDraftSourceName: Dispatch<SetStateAction<string>>;
  setIsCreating: Dispatch<SetStateAction<boolean>>;
  setNameError: Dispatch<SetStateAction<string>>;
  setSelectedName: Dispatch<SetStateAction<string>>;
  setSpritePrefixError: Dispatch<SetStateAction<string>>;
  setSpritePrefixTouched: Dispatch<SetStateAction<boolean>>;
  setSyncedBackgroundKey: Dispatch<SetStateAction<string>>;
}

export function useBackgroundCatalogMutations({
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
}: UseBackgroundCatalogMutationsOptions) {
  const { showToast } = useToast();
  const { t } = useI18n();
  const identityInFlightRef = useRef<Promise<{ id?: string; name: string; originalName: string } | undefined> | null>(
    null,
  );
  const reportBatch = useBatchReport();
  const batchDeleteInFlightRef = useRef<Promise<unknown> | null>(null);

  const saveMutation = useMutation({
    mutationKey: saveBackgroundMutationKey,
    mutationFn: ({ background, originalName }: BackgroundSaveRequest) => saveBackground(background, originalName),
    onMutate: () => ({ key: activeBackgroundKeyRef.current, openCount: openCountRef.current }),
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("background.error.saveFallback"),
        title: t("common.saveFailed"),
      });
    },
    onSuccess(background, variables, startedAt) {
      const nextKey = background.id || `name:${background.name}`;
      deletedBackgroundKeysRef.current.delete(nextKey);
      deletedBackgroundKeysRef.current.delete(`name:${background.name}`);
      queryClient.setQueryData<Background[]>(backgroundsQueryKey, (current = []) =>
        upsertCatalogBackground(current, background, variables.originalName),
      );
      showToast({ kind: "success", title: t("background.toast.saved") });
      // A save may end after something else was opened: that stays open, with what was typed there.
      const isStillOpen = variables.originalName
        ? !isCreatingRef.current && activeBackgroundKeyRef.current === startedAt.key
        : openCountRef.current === startedAt.openCount;
      if (!isStillOpen) {
        closedDrafts.amend(background, (draft) => mergeSavedBackground(draft, variables.background, background));
        return;
      }
      isCreatingRef.current = false;
      activeBackgroundKeyRef.current = nextKey;
      setSyncedBackgroundKey(nextKey);
      setIsCreating(false);
      setSpritePrefixTouched(false);
      if (!variables.originalName) {
        setNameError("");
        setSpritePrefixError("");
      }
      setSelectedName(background.name);
      setDraft((current) =>
        variables.originalName
          ? mergeSavedBackground(current, variables.background, background)
          : structuredClone(background),
      );
      setDraftSourceName(background.name);
    },
  });

  const savingNames = useMutationState({
    filters: { mutationKey: saveBackgroundMutationKey, status: "pending" },
    select: (mutation) => (mutation.state.variables as BackgroundSaveRequest).originalName,
  });

  const identityMutation = useMutation({
    mutationFn: async ({
      background,
      originalName,
      sourceKey,
    }: {
      background: Background;
      field: "name" | "sprite_prefix";
      originalName: string;
      sourceKey: string;
    }) => {
      if (batchDeleteInFlightRef.current) {
        await batchDeleteInFlightRef.current.catch(() => undefined);
      }
      if (
        deletedBackgroundKeysRef.current.has(sourceKey) ||
        deletedBackgroundKeysRef.current.has(`name:${originalName}`)
      ) {
        return background;
      }
      await discardAutoSaveRef.current(sourceKey);
      const request = saveBackground(background, originalName);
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
        message: error instanceof Error ? error.message : t("background.error.saveFallback"),
        title: t("common.saveFailed"),
      });
    },
    onSuccess(background, variables) {
      if (
        deletedBackgroundKeysRef.current.has(variables.sourceKey) ||
        deletedBackgroundKeysRef.current.has(`name:${variables.originalName}`)
      ) {
        return;
      }
      const nextKey = background.id || `name:${background.name}`;
      queryClient.setQueryData<Background[]>(backgroundsQueryKey, (current = []) =>
        upsertCatalogBackground(current, background, variables.originalName),
      );
      if (!isCreatingRef.current && activeBackgroundKeyRef.current === variables.sourceKey) {
        activeBackgroundKeyRef.current = nextKey;
        setSyncedBackgroundKey(nextKey);
        setSelectedName(background.name);
        setDraftSourceName(background.name);
        setDraft((current) => ({
          ...current,
          ...(background.id ? { id: background.id } : {}),
          bgm_list: background.bgm_list,
          name: variables.field === "name" ? background.name : current.name,
          sprite_prefix: variables.field === "sprite_prefix" ? background.sprite_prefix : current.sprite_prefix,
          sprites: background.sprites,
        }));
        if (variables.field === "name") {
          setNameError("");
        } else {
          setSpritePrefixError("");
        }
      }
      showToast({ kind: "success", title: t("background.toast.saved") });
    },
  });

  const deleteMutation = useMutation({
    mutationKey: deleteBackgroundMutationKey,
    mutationFn: async (targetName: string) => {
      const target = data.find((item) => item.name === targetName);
      const targetKey = target ? target.id || `name:${target.name}` : `name:${targetName}`;
      deletedBackgroundKeysRef.current.add(targetKey);
      deletedBackgroundKeysRef.current.add(`name:${targetName}`);
      await cancelAutoSaveRef.current(targetKey);
      return deleteBackground(targetName);
    },
    onSuccess(_result, deletedName) {
      setSelectedName((current) => (current === deletedName ? "" : current));
      queryClient.setQueryData<Background[]>(backgroundsQueryKey, (current) =>
        current?.filter((item) => item.name !== deletedName),
      );
      queryClient.invalidateQueries({ queryKey: backgroundsQueryKey });
      showToast({ kind: "success", title: t("background.toast.deleted") });
    },
    onError(error, deletedName) {
      const target = data.find((item) => item.name === deletedName);
      if (target?.id) {
        deletedBackgroundKeysRef.current.delete(target.id);
        restoreAutoSaveRef.current(target.id);
      }
      deletedBackgroundKeysRef.current.delete(`name:${deletedName}`);
      restoreAutoSaveRef.current(`name:${deletedName}`);
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("background.error.deleteFallback"),
        title: t("common.deleteFailed"),
      });
    },
  });

  const deletingNames = useMutationState({
    filters: { mutationKey: deleteBackgroundMutationKey, status: "pending" },
    select: (mutation) => mutation.state.variables as string,
  });

  const importMutation = useMutation({
    mutationFn: ({ paths }: BackgroundImportRequest) => importBackgrounds(paths),
    onSuccess(imported, { keepSelection }) {
      for (const item of imported) {
        if (item.id) {
          deletedBackgroundKeysRef.current.delete(item.id);
        }
        deletedBackgroundKeysRef.current.delete(`name:${item.name}`);
        closedDrafts.take(item);
      }
      queryClient.invalidateQueries({ queryKey: backgroundsQueryKey });
      const lastImported = imported[imported.length - 1];
      if (lastImported && !keepSelection?.()) {
        openCountRef.current += 1;
        isCreatingRef.current = false;
        setIsCreating(false);
        setSelectedName(lastImported.name);
        setDraft(structuredClone(lastImported));
        setDraftSourceName(lastImported.name);
      }
      showToast({ kind: "success", title: t("background.toast.importComplete", { count: imported.length }) });
    },
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("background.error.importFallback"),
        title: t("common.importFailed"),
      });
    },
  });

  const exportMutation = useMutation({
    mutationFn: (name: string) => exportBackground(name),
    onSuccess(path) {
      showToast({ kind: "success", message: path, title: t("background.toast.exportComplete") });
    },
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("background.error.exportFallback"),
        title: t("common.exportFailed"),
      });
    },
  });

  const batchDeleteBackgrounds = useCallback(
    async (targets: Background[], control?: BatchRunControl): Promise<string[]> => {
      if (targets.length === 0) {
        return [];
      }
      const identityResult = identityInFlightRef.current
        ? await identityInFlightRef.current.catch(() => undefined)
        : undefined;
      const runBatch = async () => {
        const latestCatalog = queryClient.getQueryData<Background[]>(backgroundsQueryKey) ?? [];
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
            deletedBackgroundKeysRef.current.add(targetKey);
            deletedBackgroundKeysRef.current.add(`name:${target.name}`);
            deletedBackgroundKeysRef.current.add(`name:${deleteName}`);
            await cancelAutoSaveRef.current(targetKey);
            try {
              await deleteBackground(deleteName);
              deletedNames.add(target.name);
              deletedNames.add(deleteName);
            } catch (error) {
              if (target.id) {
                deletedBackgroundKeysRef.current.delete(target.id);
              }
              deletedBackgroundKeysRef.current.delete(`name:${target.name}`);
              deletedBackgroundKeysRef.current.delete(`name:${deleteName}`);
              restoreAutoSaveRef.current(targetKey);
              throw error;
            }
          },
          control,
        );
        const { succeeded } = result;
        if (succeeded.length > 0) {
          setSelectedName((current) => (deletedNames.has(current) ? "" : current));
          queryClient.setQueryData<Background[]>(backgroundsQueryKey, (current) =>
            current?.filter((item) => !deletedNames.has(item.name)),
          );
        }
        // Also after a failed delete: the computer may have removed the entry before it met the error.
        void queryClient.invalidateQueries({ queryKey: backgroundsQueryKey });
        reportBatch(result, {
          action: "delete",
          fallback: t("background.error.deleteFallback"),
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
    [cancelAutoSaveRef, deletedBackgroundKeysRef, queryClient, restoreAutoSaveRef, setSelectedName, reportBatch, t],
  );

  const batchExportBackgrounds = useCallback(
    async (targets: Background[], control?: BatchRunControl): Promise<string[]> => {
      if (targets.length === 0) {
        return [];
      }
      let path: string | undefined;
      const result = await runBatchSequence(
        targets,
        async (target, index) => {
          path = await exportBackground(target.name, { openFolder: index === targets.length - 1 });
        },
        control,
      );
      reportBatch(result, {
        action: "export",
        fallback: t("background.error.exportFallback"),
        nameOf: (item) => item.name,
        path,
      });
      return result.succeeded.map((item) => item.id || `name:${item.name}`);
    },
    [reportBatch, t],
  );

  return {
    batchDeleteBackgrounds,
    batchExportBackgrounds,
    deleteMutation,
    deletingNames,
    exportMutation,
    identityMutation,
    importMutation,
    saveMutation,
    savingNames,
  };
}
