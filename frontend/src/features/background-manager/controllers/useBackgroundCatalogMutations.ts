import { useCallback, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { useMutation, type QueryClient } from "@tanstack/react-query";

import {
  backgroundsQueryKey,
  deleteBackground,
  exportBackground,
  importBackgrounds,
  saveBackground,
} from "../../../entities/background/repository";
import type { Background } from "../../../entities/config/types";
import { useI18n } from "../../../shared/i18n";
import { formatPlatformError } from "../../../shared/platform/errors";
import { runBatchSequence, useToast } from "../../../shared/ui";
import { upsertCatalogBackground } from "../backgroundUtils";

interface UseBackgroundCatalogMutationsOptions {
  activeBackgroundKeyRef: MutableRefObject<string>;
  cancelAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  data: Background[];
  deletedBackgroundKeysRef: MutableRefObject<Set<string>>;
  discardAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  flushAutoSaveRef: MutableRefObject<() => Promise<void>>;
  isCreatingRef: MutableRefObject<boolean>;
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
  data,
  deletedBackgroundKeysRef,
  discardAutoSaveRef,
  flushAutoSaveRef,
  isCreatingRef,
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
  const batchDeleteInFlightRef = useRef<Promise<unknown> | null>(null);

  const saveMutation = useMutation({
    mutationFn: ({ background, originalName }: { background: Background; originalName?: string }) =>
      saveBackground(background, originalName),
    onError(error) {
      showToast({
        kind: "error",
        message: formatPlatformError(error, t) || t("background.error.saveFallback"),
        title: t("common.saveFailed"),
      });
    },
    onSuccess(background, variables) {
      const nextKey = background.id || `name:${background.name}`;
      deletedBackgroundKeysRef.current.delete(nextKey);
      deletedBackgroundKeysRef.current.delete(`name:${background.name}`);
      isCreatingRef.current = false;
      activeBackgroundKeyRef.current = nextKey;
      setSyncedBackgroundKey(nextKey);
      queryClient.setQueryData<Background[]>(backgroundsQueryKey, (current = []) =>
        upsertCatalogBackground(current, background, variables.originalName),
      );
      setIsCreating(false);
      setSpritePrefixTouched(false);
      if (!variables.originalName) {
        setNameError("");
        setSpritePrefixError("");
      }
      setSelectedName(background.name);
      setDraft((current) =>
        variables.originalName
          ? {
              ...structuredClone(background),
              name: current.name,
              sprite_prefix: current.sprite_prefix,
            }
          : structuredClone(background),
      );
      setDraftSourceName(background.name);
      showToast({ kind: "success", title: t("background.toast.saved") });
    },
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
        message: formatPlatformError(error, t) || t("background.error.saveFallback"),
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
      queryClient.invalidateQueries({ queryKey: backgroundsQueryKey });
      showToast({ kind: "success", title: t("background.toast.deleted") });
    },
    onError(error, deletedName) {
      const target = data.find((item) => item.name === deletedName);
      const targetKey = target ? target.id || `name:${target.name}` : `name:${deletedName}`;
      if (target?.id) {
        deletedBackgroundKeysRef.current.delete(target.id);
      }
      deletedBackgroundKeysRef.current.delete(`name:${deletedName}`);
      restoreAutoSaveRef.current(targetKey);
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("background.error.deleteFallback"),
        title: t("common.deleteFailed"),
      });
    },
  });

  const importMutation = useMutation({
    mutationFn: importBackgrounds,
    onSuccess(imported) {
      for (const item of imported) {
        if (item.id) {
          deletedBackgroundKeysRef.current.delete(item.id);
        }
        deletedBackgroundKeysRef.current.delete(`name:${item.name}`);
      }
      queryClient.invalidateQueries({ queryKey: backgroundsQueryKey });
      const lastImported = imported[imported.length - 1];
      if (lastImported) {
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
        message: formatPlatformError(error, t) || t("background.error.importFallback"),
        title: t("common.importFailed"),
      });
    },
  });

  const exportMutation = useMutation({
    mutationFn: async (name: string) => {
      await flushAutoSaveRef.current();
      return exportBackground(name);
    },
    onSuccess(path) {
      showToast({ kind: "success", message: path, title: t("background.toast.exportComplete") });
    },
    onError(error) {
      showToast({
        kind: "error",
        message: formatPlatformError(error, t) || t("background.error.exportFallback"),
        title: t("common.exportFailed"),
      });
    },
  });

  const batchDeleteBackgrounds = useCallback(
    async (targets: Background[]): Promise<string[]> => {
      if (targets.length === 0) {
        return [];
      }
      const identityResult = identityInFlightRef.current
        ? await identityInFlightRef.current.catch(() => undefined)
        : undefined;
      const runBatch = async () => {
        const latestCatalog = queryClient.getQueryData<Background[]>(backgroundsQueryKey) ?? [];
        const deletedNames = new Set<string>();
        const { failed, succeeded } = await runBatchSequence(targets, async (target) => {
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
        });
        if (succeeded.length > 0) {
          setSelectedName((current) => (deletedNames.has(current) ? "" : current));
          void queryClient.invalidateQueries({ queryKey: backgroundsQueryKey });
        }
        if (failed.length === 0) {
          showToast({ kind: "success", title: t("common.batchDeleteComplete", { count: succeeded.length }) });
        } else if (succeeded.length === 0) {
          const firstError = failed[0]?.error;
          showToast({
            kind: "error",
            message: firstError instanceof Error ? firstError.message : t("background.error.deleteFallback"),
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
    [cancelAutoSaveRef, deletedBackgroundKeysRef, queryClient, restoreAutoSaveRef, setSelectedName, showToast, t],
  );

  const batchExportBackgrounds = useCallback(
    async (targets: Background[]): Promise<void> => {
      if (targets.length === 0) {
        return;
      }
      if (targets.some((target) => (target.id || `name:${target.name}`) === activeBackgroundKeyRef.current)) {
        try {
          await flushAutoSaveRef.current();
        } catch (error) {
          showToast({
            kind: "error",
            message: formatPlatformError(error, t) || t("background.error.saveFallback"),
            title: t("common.exportFailed"),
          });
          return;
        }
      }
      const { failed, succeeded } = await runBatchSequence(targets, (target) => exportBackground(target.name));
      if (failed.length === 0) {
        showToast({ kind: "success", title: t("common.batchExportComplete", { count: succeeded.length }) });
      } else if (succeeded.length === 0) {
        const firstError = failed[0]?.error;
        showToast({
          kind: "error",
          message: formatPlatformError(firstError, t) || t("background.error.exportFallback"),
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
    [activeBackgroundKeyRef, flushAutoSaveRef, showToast, t],
  );

  return {
    batchDeleteBackgrounds,
    batchExportBackgrounds,
    deleteMutation,
    exportMutation,
    identityMutation,
    importMutation,
    saveMutation,
  };
}
