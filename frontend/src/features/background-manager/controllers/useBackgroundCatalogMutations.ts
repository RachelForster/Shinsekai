import { useCallback, useMemo, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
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
import {
  adoptFiles,
  backgroundKey,
  mergeSavedBackground,
  restartRunningList,
  upsertCatalogBackground,
} from "../backgroundUtils";

const deleteBackgroundMutationKey = [...backgroundsQueryKey, "delete"];
const saveBackgroundMutationKey = [...backgroundsQueryKey, "save"];

interface BackgroundSaveRequest {
  background: Background;
  /** The name a saved group has on disk; none when a new group is created. */
  originalName?: string;
}

type BackgroundDeletion = Pick<Background, "id" | "name">;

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
  /** Whether something was typed in the form for a new group. */
  newFormRef: MutableRefObject<{ hasText: boolean }>;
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
  /** Whether the folder in the draft was typed by hand; otherwise it is only a suggestion. */
  spritePrefixTouched: boolean;
}

export function useBackgroundCatalogMutations({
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
}: UseBackgroundCatalogMutationsOptions) {
  const { showToast } = useToast();
  const { t } = useI18n();
  const identityInFlightRef = useRef<Promise<{ id?: string; name: string; originalName: string } | undefined> | null>(
    null,
  );
  const reportBatch = useBatchReport();
  const batchDeleteInFlightRef = useRef<Promise<unknown> | null>(null);
  /** The save of a group's batch tags; a rename or a delete has to come after it. */
  const tagsSaveInFlightRef = useRef<Promise<unknown> | null>(null);

  const saveMutation = useMutation({
    mutationKey: saveBackgroundMutationKey,
    mutationFn: ({ background, originalName }: BackgroundSaveRequest) => {
      if (!originalName) {
        return saveBackground(background, originalName);
      }
      const request = discardAutoSaveRef
        .current(backgroundKey({ id: background.id, name: originalName }))
        .then(() => saveBackground(background, originalName));
      tagsSaveInFlightRef.current = request.catch(() => undefined);
      return request;
    },
    onMutate: () => ({ key: activeBackgroundKeyRef.current, openCount: openCountRef.current }),
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("background.error.saveFallback"),
        title: t("common.saveFailed"),
      });
    },
    onSuccess(background, variables, startedAt) {
      const nextKey = backgroundKey(background);
      if (!variables.originalName) {
        deletedBackgroundKeysRef.current.delete(nextKey);
        deletedBackgroundKeysRef.current.delete(`name:${background.name}`);
      }
      queryClient.setQueryData<Background[]>(backgroundsQueryKey, (current = []) =>
        upsertCatalogBackground(current, background, variables.originalName),
      );
      restartRunningList(queryClient);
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
      setDraft((current) => ({
        ...mergeSavedBackground(current, variables.background, background),
        ...(variables.originalName || spritePrefixTouched ? {} : { sprite_prefix: background.sprite_prefix }),
      }));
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
      originalPrefix: string;
      sourceKey: string;
    }) => {
      if (batchDeleteInFlightRef.current) {
        await batchDeleteInFlightRef.current.catch(() => undefined);
      }
      await tagsSaveInFlightRef.current;
      await discardAutoSaveRef.current(sourceKey);
      // Only now, because the group may have been deleted while this was waiting.
      if (
        deletedBackgroundKeysRef.current.has(sourceKey) ||
        deletedBackgroundKeysRef.current.has(`name:${originalName}`)
      ) {
        return background;
      }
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
    onMutate: () => ({ openCount: openCountRef.current }),
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("background.error.saveFallback"),
        title: t("common.saveFailed"),
      });
    },
    onSuccess(background, variables, startedAt) {
      if (
        deletedBackgroundKeysRef.current.has(variables.sourceKey) ||
        deletedBackgroundKeysRef.current.has(`name:${variables.originalName}`)
      ) {
        return;
      }
      const nextKey = backgroundKey(background);
      // The new name may be the one of a group that was deleted before.
      deletedBackgroundKeysRef.current.delete(`name:${background.name}`);
      queryClient.setQueryData<Background[]>(backgroundsQueryKey, (current = []) =>
        upsertCatalogBackground(current, background, variables.originalName),
      );
      restartRunningList(queryClient);
      // A group that was opened again since then shows the former name and folder, although nobody typed them.
      const isReopened = openCountRef.current !== startedAt.openCount;
      const isUntouched = (shown: string, sent: string, former: string) =>
        shown.trim() === sent || (isReopened && shown === former);
      const adoptRename = (current: Background): Background => ({
        ...adoptFiles(current, background),
        ...(background.id ? { id: background.id } : {}),
        name: isUntouched(current.name, variables.background.name, variables.originalName)
          ? background.name
          : current.name,
        sprite_prefix: isUntouched(current.sprite_prefix, variables.background.sprite_prefix, variables.originalPrefix)
          ? background.sprite_prefix
          : current.sprite_prefix,
      });
      if (!isCreatingRef.current && activeBackgroundKeyRef.current === variables.sourceKey) {
        activeBackgroundKeyRef.current = nextKey;
        setSyncedBackgroundKey(nextKey);
        setSelectedName(background.name);
        setDraftSourceName(background.name);
        setDraft(adoptRename);
        if (variables.field === "name") {
          setNameError("");
        } else {
          setSpritePrefixError("");
        }
      } else {
        closedDrafts.amend(background, adoptRename);
      }
      showToast({ kind: "success", title: t("background.toast.saved") });
    },
  });

  const deleteMutation = useMutation({
    mutationKey: deleteBackgroundMutationKey,
    mutationFn: async (target: BackgroundDeletion) => {
      const targetName = target.name;
      const targetKey = backgroundKey(target);
      deletedBackgroundKeysRef.current.add(targetKey);
      deletedBackgroundKeysRef.current.add(`name:${targetName}`);
      await cancelAutoSaveRef.current(targetKey);
      await tagsSaveInFlightRef.current;
      const renamed = await identityInFlightRef.current;
      const names = [targetName, renamed?.originalName === targetName ? renamed.name : targetName];
      await deleteBackground(names[1]);
      return names;
    },
    onSuccess(deletedNames) {
      setSelectedName((current) => (deletedNames.includes(current) ? "" : current));
      queryClient.setQueryData<Background[]>(backgroundsQueryKey, (current) =>
        current?.filter((item) => !deletedNames.includes(item.name)),
      );
      queryClient.invalidateQueries({ queryKey: backgroundsQueryKey });
      showToast({ kind: "success", title: t("background.toast.deleted") });
    },
    onError(error, target) {
      for (const key of [backgroundKey(target), `name:${target.name}`]) {
        deletedBackgroundKeysRef.current.delete(key);
        restoreAutoSaveRef.current(key);
      }
      // The list may still have the name from before a rename that the delete was waiting for.
      void queryClient.invalidateQueries({ queryKey: backgroundsQueryKey });
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("background.error.deleteFallback"),
        title: t("common.deleteFailed"),
      });
    },
  });

  const deletingKeys = useMutationState({
    filters: { mutationKey: deleteBackgroundMutationKey, status: "pending" },
    select: (mutation) => backgroundKey(mutation.state.variables as BackgroundDeletion),
  });
  // The names in the list, because a rename may still be answered while the group is being deleted.
  const deletingNames = useMemo(
    () => data.filter((item) => deletingKeys.includes(backgroundKey(item))).map((item) => item.name),
    [data, deletingKeys],
  );

  const importMutation = useMutation({
    mutationFn: ({ paths }: BackgroundImportRequest) => importBackgrounds(paths),
    onSuccess(imported, { keepSelection }) {
      for (const item of imported) {
        if (item.id) {
          deletedBackgroundKeysRef.current.delete(item.id);
        }
        deletedBackgroundKeysRef.current.delete(`name:${item.name}`);
        closedDrafts.forget(item);
      }
      queryClient.invalidateQueries({ queryKey: backgroundsQueryKey });
      const lastImported = imported[imported.length - 1];
      if (lastImported && !newFormRef.current.hasText && !keepSelection?.()) {
        openCountRef.current += 1;
        activeBackgroundKeyRef.current = "";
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
