import { useState } from "react";
import { useMutation } from "@tanstack/react-query";

import {
  awakenCharacterMemory,
  deleteCharacterMemories,
  deleteCharacterMemory,
  exportCharacterMemories,
  pinCharacterMemory,
  rememberCharacterMemory,
  searchCharacterMemories,
} from "../../entities/character/repository";
import { useI18n } from "../../shared/i18n";
import type { CharacterMemoryList } from "../../shared/platform/types";
import { useToast } from "../../shared/ui";
import { saveMemoriesTextFile } from "./memoryExport";

const MEMORY_SEARCH_LIMIT = 200;

interface UseCharacterMemoryMutationsOptions {
  activeSearchQuery: string;
  addAsCanon: boolean;
  applyListMutationResult: (name: string, result: CharacterMemoryList) => void;
  bumpSearchGeneration: () => number;
  clearSearch: () => void;
  displayName?: string;
  ensureReady: () => Promise<boolean>;
  isCurrentSearchRequest: (generation: number, targetName: string) => boolean;
  memoryInput: string;
  memoryName: string;
  removeFromSelection: (memoryIds: Iterable<string>) => void;
  searchData: CharacterMemoryList | null;
  searching: boolean;
  selectedIds: ReadonlySet<string>;
  setActiveSearchQuery: (query: string) => void;
  setAddAsCanon: (value: boolean) => void;
  setListPage: (page: number) => void;
  setMemoryInput: (value: string) => void;
  setSearchData: React.Dispatch<React.SetStateAction<CharacterMemoryList | null>>;
  setSearchInput: (value: string) => void;
  setSearchPage: (page: number) => void;
  setSelectedIds: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>;
}

export function useCharacterMemoryMutations({
  activeSearchQuery,
  addAsCanon,
  applyListMutationResult,
  bumpSearchGeneration,
  clearSearch,
  displayName,
  ensureReady,
  isCurrentSearchRequest,
  memoryInput,
  memoryName,
  removeFromSelection,
  searchData,
  searching,
  selectedIds,
  setActiveSearchQuery,
  setAddAsCanon,
  setListPage,
  setMemoryInput,
  setSearchData,
  setSearchInput,
  setSearchPage,
  setSelectedIds,
}: UseCharacterMemoryMutationsOptions) {
  const { showToast } = useToast();
  const { t } = useI18n();
  const [exportPending, setExportPending] = useState(false);

  const searchMutation = useMutation({
    mutationFn: ({ limit, name, query }: { generation: number; limit: number; name: string; query: string }) =>
      searchCharacterMemories({ limit, name, query }),
    onError(error, variables) {
      if (!isCurrentSearchRequest(variables.generation, variables.name)) {
        return;
      }
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("character.memory.error"),
        title: t("character.memory.search"),
      });
    },
    onSuccess(result, variables) {
      if (!isCurrentSearchRequest(variables.generation, variables.name)) {
        return;
      }
      const nextQuery = variables.query.trim();
      if (nextQuery !== activeSearchQuery) {
        setSelectedIds(new Set());
      }
      setActiveSearchQuery(nextQuery);
      setSearchData(result);
      setSearchPage(1);
    },
  });

  const syncUpdatedListIntoSearch = (result: CharacterMemoryList) => {
    setSearchData((current) => {
      if (!current) {
        return current;
      }
      const byId = new Map(result.memories.map((item) => [item.id, item]));
      const memories = current.memories.map((item) => byId.get(item.id) ?? item);
      return { ...current, memories };
    });
  };

  const addMutation = useMutation({
    mutationFn: () =>
      addAsCanon
        ? rememberCharacterMemory(memoryName, memoryInput, { kind: "canon", pinned: true })
        : rememberCharacterMemory(memoryName, memoryInput),
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("character.memory.error"),
        title: t("character.memory.add"),
      });
    },
    onSuccess(result) {
      bumpSearchGeneration();
      setMemoryInput("");
      setAddAsCanon(false);
      setSearchInput("");
      setActiveSearchQuery("");
      setSearchData(null);
      setListPage(1);
      setSearchPage(1);
      applyListMutationResult(memoryName, result);
      showToast({ kind: "success", title: t("character.memory.add") });
    },
  });

  const pinMutation = useMutation({
    mutationFn: ({ memoryId, name, pinned }: { memoryId: string; name: string; pinned: boolean }) =>
      pinCharacterMemory({ memoryId, name, pinned }),
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("character.memory.error"),
        title: t("character.memory.pin"),
      });
    },
    onSuccess(result, variables) {
      applyListMutationResult(variables.name, result);
      syncUpdatedListIntoSearch(result);
    },
  });

  const awakenMutation = useMutation({
    mutationFn: ({ memoryId, name }: { memoryId: string; name: string }) => awakenCharacterMemory({ memoryId, name }),
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("character.memory.error"),
        title: t("character.memory.awaken"),
      });
    },
    onSuccess(result, variables) {
      applyListMutationResult(variables.name, result);
      syncUpdatedListIntoSearch(result);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: ({ memoryId, name }: { memoryId: string; name: string }) => deleteCharacterMemory(name, memoryId),
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("character.memory.error"),
        title: t("character.memory.delete"),
      });
    },
    onSuccess(result, variables) {
      applyListMutationResult(variables.name, result);
      removeFromSelection([variables.memoryId]);
      setSearchData((current) => {
        if (!current) {
          return current;
        }
        const memories = current.memories.filter((memory) => memory.id !== variables.memoryId);
        return { ...current, count: memories.length, memories };
      });
    },
  });

  const deleteManyMutation = useMutation({
    mutationFn: ({ memoryIds, name }: { memoryIds: string[]; name: string }) =>
      deleteCharacterMemories(name, memoryIds),
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("character.memory.error"),
        title: t("character.memory.batchDeleteTitle"),
      });
    },
    onSuccess(result, variables) {
      applyListMutationResult(variables.name, result);
      // Prefer the backend's explicit report; the returned window may not contain every id.
      const reportedDeleted = Array.isArray(result.deleted) ? result.deleted : null;
      const failedCount = Array.isArray(result.failed) ? result.failed.length : 0;
      const removedIds = new Set(reportedDeleted ?? variables.memoryIds);
      setSearchData((current) => {
        if (!current) {
          return current;
        }
        const memories = current.memories.filter((memory) => !removedIds.has(memory.id));
        return { ...current, count: memories.length, memories };
      });
      removeFromSelection(removedIds);
      showToast({
        kind: failedCount > 0 ? "info" : "success",
        message: failedCount > 0 ? t("character.memory.batchDeletePartial", { failed: failedCount }) : undefined,
        title: t("character.memory.batchDeleteSuccess", { count: removedIds.size }),
      });
    },
  });

  const retryActiveSearch = async (queryText = activeSearchQuery, generation?: number, targetName = memoryName) => {
    const trimmed = queryText.trim();
    if (!targetName || !trimmed) {
      return;
    }
    const activeGeneration = generation ?? bumpSearchGeneration();
    if (!isCurrentSearchRequest(activeGeneration, targetName)) {
      return;
    }
    try {
      await searchMutation.mutateAsync({
        generation: activeGeneration,
        limit: MEMORY_SEARCH_LIMIT,
        name: targetName,
        query: trimmed,
      });
    } catch {
      // onError surfaces the failure via toast.
    }
  };

  const runSearch = async (queryText: string) => {
    const trimmed = queryText.trim();
    if (!memoryName) return;
    if (!trimmed) {
      clearSearch();
      return;
    }
    const targetName = memoryName;
    const generation = bumpSearchGeneration();
    if (!(await ensureReady())) return;
    if (!isCurrentSearchRequest(generation, targetName)) return;
    await retryActiveSearch(trimmed, generation, targetName);
  };

  const add = async () => {
    if (!(await ensureReady())) return;
    addMutation.mutate();
  };

  const deleteMemory = async (input: { memoryId: string; name: string }) => {
    if (!(await ensureReady())) return;
    deleteMutation.mutate(input);
  };

  const deleteMemories = async (input: { memoryIds: string[]; name: string }) => {
    const memoryIds = Array.from(new Set(input.memoryIds.filter(Boolean)));
    if (!input.name || memoryIds.length === 0) return;
    if (!(await ensureReady())) return;
    try {
      await deleteManyMutation.mutateAsync({ memoryIds, name: input.name });
    } catch {
      // onError surfaces the failure via toast.
    }
  };

  /**
   * Export via the backend so the file covers every memory, not just the loaded window.
   * Selection wins; otherwise an active search exports its results; otherwise everything.
   */
  const exportMemories = async () => {
    if (!memoryName) return;
    const memoryIds =
      selectedIds.size > 0
        ? Array.from(selectedIds)
        : searching
          ? (searchData?.memories ?? []).map((memory) => memory.id).filter(Boolean)
          : undefined;
    if (memoryIds && memoryIds.length === 0) return;
    if (!(await ensureReady())) return;
    setExportPending(true);
    try {
      const exported = await exportCharacterMemories({
        labels: {
          canon: t("character.memory.clarity.canon"),
          createdAt: t("character.memory.exportCreatedAt"),
          detail: t("character.memory.exportDetail"),
          exportedAt: t("character.memory.exportExportedAt"),
          header: t("character.memory.exportHeader"),
          total: t("character.memory.exportTotal"),
        },
        memoryIds,
        name: memoryName,
      });
      const saved = await saveMemoriesTextFile(displayName || memoryName, exported.text);
      showToast({
        kind: "success",
        message: t("character.memory.exportSavedTo", { path: saved.path ?? saved.name }),
        title: t("character.memory.exportSuccess"),
      });
    } catch (error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : String(error),
        title: t("character.memory.exportFailed"),
      });
    } finally {
      setExportPending(false);
    }
  };

  const pinMemory = async (input: { memoryId: string; name: string; pinned: boolean }) => {
    if (!(await ensureReady())) return;
    pinMutation.mutate(input);
  };

  const awakenMemory = async (input: { memoryId: string; name: string }) => {
    if (!(await ensureReady())) return;
    awakenMutation.mutate(input);
  };

  return {
    add,
    addPending: addMutation.isPending,
    awakenMemory,
    awakenPending: awakenMutation.isPending,
    deleteManyPending: deleteManyMutation.isPending,
    deleteMemories,
    deleteMemory,
    deletePending: deleteMutation.isPending,
    exportMemories,
    exportPending,
    pinMemory,
    pinPending: pinMutation.isPending,
    retryActiveSearch,
    runSearch,
    searchError: searchMutation.error,
    searchIsError: searchMutation.isError,
    searchPending: searchMutation.isPending,
  };
}
