import { useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";

import { getMem0Status, listCharacterMemories } from "../../entities/character/repository";
import { installMissingRuntimeDependency } from "../../entities/chat/repository";
import { useI18n } from "../../shared/i18n";
import type { CharacterMemoryList, TaskSnapshot } from "../../shared/platform/types";
import { useToast } from "../../shared/ui";
import { extractMemoryDependencyError, isMemoryResponseLoading, MEMORY_LOADING_POLL_MS } from "./memoryResponseState";
import { useCharacterMemoryMutations } from "./useCharacterMemoryMutations";

/** Rows shown per page. */
export const MEMORY_PAGE_SIZE = 10;
/** Rows fetched from the backend per request; one window covers MEMORY_WINDOW_SIZE / MEMORY_PAGE_SIZE pages. */
export const MEMORY_WINDOW_SIZE = 200;
const PAGES_PER_WINDOW = MEMORY_WINDOW_SIZE / MEMORY_PAGE_SIZE;

const memoryQueryRoot = (name: string) => ["character-memories", name] as const;
const memoryQueryKey = (name: string, offset: number) => ["character-memories", name, offset] as const;

interface UseCharacterMemoryControllerOptions {
  displayName?: string;
  memoryName: string;
}

export function useCharacterMemoryController({ displayName, memoryName }: UseCharacterMemoryControllerOptions) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { t } = useI18n();
  const [memoryInput, setMemoryInput] = useState("");
  const [addAsCanon, setAddAsCanon] = useState(false);
  const [memoryDepOpen, setMemoryDepOpen] = useState(false);
  const [memoryDepInstalling, setMemoryDepInstalling] = useState(false);
  const [memoryDepTask, setMemoryDepTask] = useState<TaskSnapshot | null>(null);
  const [mem0LoadingOpen, setMem0LoadingOpen] = useState(false);
  const [mem0LoadingMessage, setMem0LoadingMessage] = useState("");
  const [mem0Task, setMem0Task] = useState<TaskSnapshot | null>(null);
  const [mem0Checking, setMem0Checking] = useState(false);
  const [listPage, setListPage] = useState(1);
  const [searchPage, setSearchPage] = useState(1);
  const [searchData, setSearchData] = useState<CharacterMemoryList | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [activeSearchQuery, setActiveSearchQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  // Automatic window fetching only starts once mem0 readiness was confirmed for this character.
  const [listEnabledFor, setListEnabledFor] = useState<string | null>(null);
  const searchGenerationRef = useRef(0);
  const latestMemoryNameRef = useRef(memoryName);
  latestMemoryNameRef.current = memoryName;
  const bumpSearchGeneration = () => {
    searchGenerationRef.current += 1;
    return searchGenerationRef.current;
  };
  const isCurrentSearchRequest = (generation: number, targetName: string) =>
    searchGenerationRef.current === generation && latestMemoryNameRef.current === targetName;

  const listOffset = Math.floor((Math.max(1, listPage) - 1) / PAGES_PER_WINDOW) * MEMORY_WINDOW_SIZE;

  const reportMem0StatusError = (error: unknown) => {
    console.error("Failed to get mem0 status", error);
    setMem0Task(null);
    setMem0LoadingOpen(false);
    setMem0LoadingMessage(t("character.memory.error"));
    showToast({
      kind: "error",
      message: error instanceof Error ? error.message : t("character.memory.error"),
      title: t("common.operationFailed"),
    });
  };

  const query = useQuery({
    enabled: Boolean(memoryName) && listEnabledFor === memoryName,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === memoryName ? keepPreviousData(previous) : undefined,
    queryFn: () => listCharacterMemories(memoryName, { limit: MEMORY_WINDOW_SIZE, offset: listOffset }),
    queryKey: memoryQueryKey(memoryName, listOffset),
    refetchInterval: (currentQuery) =>
      isMemoryResponseLoading(currentQuery.state.data) ? MEMORY_LOADING_POLL_MS : false,
  });

  const searching = Boolean(activeSearchQuery);
  const activeResponse = searching ? (searchData ?? query.data) : query.data;
  const depError = useMemo(() => extractMemoryDependencyError(activeResponse), [activeResponse]);
  const responseLoading = isMemoryResponseLoading(activeResponse);

  const memoryPage = searching ? searchPage : listPage;
  const listData = depError || isMemoryResponseLoading(query.data) ? undefined : query.data;
  const effectiveSearchData = depError || isMemoryResponseLoading(searchData) ? null : searchData;
  // While a new window loads, react-query keeps the previous window as placeholder; never slice it.
  const listWindowPending = Boolean(listData && query.isPlaceholderData);
  const listTotal = listData ? (listData.total ?? (listData.offset ?? listOffset) + listData.memories.length) : 0;
  const totalCount =
    depError || responseLoading ? 0 : searching ? (effectiveSearchData?.memories.length ?? 0) : listTotal;
  const loadedMemories: CharacterMemoryList["memories"] =
    depError || responseLoading
      ? []
      : searching
        ? (effectiveSearchData?.memories ?? [])
        : listWindowPending
          ? []
          : (listData?.memories ?? []);
  const memoryTotalPages = Math.max(1, Math.ceil(totalCount / MEMORY_PAGE_SIZE));

  const pagedData = useMemo((): CharacterMemoryList | undefined => {
    if (depError || responseLoading) {
      return undefined;
    }
    if (searching) {
      if (!effectiveSearchData) return undefined;
      const start = (searchPage - 1) * MEMORY_PAGE_SIZE;
      return {
        ...effectiveSearchData,
        memories: effectiveSearchData.memories.slice(start, start + MEMORY_PAGE_SIZE),
        total: effectiveSearchData.memories.length,
      };
    }
    if (!listData) {
      return undefined;
    }
    if (listWindowPending) {
      return { ...listData, count: 0, memories: [], total: listTotal };
    }
    const windowOffset = listData.offset ?? listOffset;
    const start = Math.max(0, (listPage - 1) * MEMORY_PAGE_SIZE - windowOffset);
    return {
      ...listData,
      memories: listData.memories.slice(start, start + MEMORY_PAGE_SIZE),
      total: listTotal,
    };
  }, [
    depError,
    effectiveSearchData,
    listData,
    listOffset,
    listPage,
    listTotal,
    listWindowPending,
    responseLoading,
    searchPage,
    searching,
  ]);

  const setMemoryPage = (updater: number | ((page: number) => number)) => {
    const apply = (current: number) => (typeof updater === "function" ? updater(current) : updater);
    if (searching) {
      setSearchPage(apply);
    } else {
      setListPage(apply);
    }
  };

  useEffect(() => {
    bumpSearchGeneration();
    setAddAsCanon(false);
    setSearchInput("");
    setActiveSearchQuery("");
    setSearchData(null);
    setListPage(1);
    setSearchPage(1);
    setSelectedIds(new Set());
  }, [memoryName]);

  // Clamp the page once the real total is known (e.g. after deletions shrink the list).
  useEffect(() => {
    if (searching) {
      if (effectiveSearchData) {
        setSearchPage((current) => Math.min(Math.max(current, 1), memoryTotalPages));
      }
    } else if (listData && !listWindowPending) {
      setListPage((current) => Math.min(Math.max(current, 1), memoryTotalPages));
    }
  }, [effectiveSearchData, listData, listWindowPending, memoryTotalPages, searching]);

  const toggleSelected = (memoryId: string, selected?: boolean) => {
    if (!memoryId) return;
    setSelectedIds((current) => {
      const next = new Set(current);
      const shouldSelect = selected ?? !next.has(memoryId);
      if (shouldSelect) next.add(memoryId);
      else next.delete(memoryId);
      return next;
    });
  };

  const setManySelected = (memoryIds: readonly string[], selected: boolean) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const memoryId of memoryIds) {
        if (!memoryId) continue;
        if (selected) next.add(memoryId);
        else next.delete(memoryId);
      }
      return next;
    });
  };

  /** Select every memory currently loaded (the current 200-row window, or all search results). */
  const selectAllVisible = () => {
    setManySelected(
      loadedMemories.map((memory) => memory.id),
      true,
    );
  };

  const clearSelection = () => setSelectedIds(new Set());

  const removeFromSelection = (memoryIds: Iterable<string>) => {
    setSelectedIds((current) => {
      let changed = false;
      const next = new Set(current);
      for (const memoryId of memoryIds) {
        changed = next.delete(memoryId) || changed;
      }
      return changed ? next : current;
    });
  };

  /**
   * Mutation endpoints answer with the first list window. Store it for offset 0 and
   * refetch any other cached window so the visible page reflects the change.
   */
  const applyListMutationResult = (name: string, result: CharacterMemoryList) => {
    const cached: CharacterMemoryList = {
      agentId: result.agentId,
      count: result.count,
      memories: result.memories,
    };
    if (result.total !== undefined) cached.total = result.total;
    if (result.offset !== undefined) cached.offset = result.offset;
    queryClient.setQueryData(memoryQueryKey(name, 0), cached);
    void queryClient.invalidateQueries({
      predicate: (cachedEntry) =>
        cachedEntry.queryKey[0] === memoryQueryRoot(name)[0] &&
        cachedEntry.queryKey[1] === name &&
        cachedEntry.queryKey[2] !== 0,
      queryKey: memoryQueryRoot(name),
    });
    setListEnabledFor(name);
  };

  const ensureReady = async (): Promise<boolean> => {
    setMem0Checking(true);
    try {
      const status = await getMem0Status();
      if (status.status === "missing_dependency") {
        void query.refetch();
        return false;
      }
      if (status.status === "loading" || status.status === "not_started" || status.status === "error") {
        setMem0Task(status.task ?? null);
        setMem0LoadingMessage(
          status.modelCached ? t("character.memory.loadingModel") : t("character.memory.downloadingModel"),
        );
        setMem0LoadingOpen(true);
        let pollStatus = status;
        while (
          pollStatus.status === "loading" ||
          pollStatus.status === "not_started" ||
          pollStatus.status === "error"
        ) {
          const pollMs = pollStatus.task?.phase === "download" ? 1000 : pollStatus.modelCached ? 2000 : 3000;
          await new Promise((resolve) => setTimeout(resolve, pollMs));
          try {
            pollStatus = await getMem0Status();
            setMem0Task(pollStatus.task ?? null);
          } catch (error) {
            reportMem0StatusError(error);
            return false;
          }
        }
        setMem0LoadingOpen(false);
        if (pollStatus.status === "missing_dependency") {
          void query.refetch();
          return false;
        }
      }
      return true;
    } catch (error) {
      reportMem0StatusError(error);
      return false;
    } finally {
      setMem0Checking(false);
    }
  };

  const installDependency = async () => {
    if (!depError) {
      return;
    }
    setMemoryDepInstalling(true);
    setMemoryDepOpen(true);
    setMemoryDepTask(null);
    try {
      await installMissingRuntimeDependency(
        { moduleName: depError.moduleName },
        { onTaskUpdate: (task) => setMemoryDepTask(task) },
      );
      showToast({ kind: "success", title: t("character.memory.depInstalled") });
      setMemoryDepOpen(false);
      setMemoryDepTask(null);
      queryClient.setQueryData(memoryQueryKey(memoryName, listOffset), {
        agentId: memoryName || "user",
        count: 0,
        memories: [],
      });
      setMemoryDepInstalling(false);
      if (await ensureReady()) {
        setListEnabledFor(memoryName);
        void query.refetch();
      }
    } catch (error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("character.memory.depInstallFailed"),
        title: t("character.memory.depInstallFailed"),
      });
    } finally {
      setMemoryDepInstalling(false);
    }
  };

  function clearSearch() {
    bumpSearchGeneration();
    if (activeSearchQuery) {
      setSelectedIds(new Set());
    }
    setSearchInput("");
    setActiveSearchQuery("");
    setSearchData(null);
    setSearchPage(1);
  }

  const mutations = useCharacterMemoryMutations({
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
  });

  const retryActiveSearchRef = useRef(mutations.retryActiveSearch);
  retryActiveSearchRef.current = mutations.retryActiveSearch;
  const isCurrentSearchRequestRef = useRef(isCurrentSearchRequest);
  isCurrentSearchRequestRef.current = isCurrentSearchRequest;
  const searchResponseLoading = searching && !depError && isMemoryResponseLoading(searchData);

  useEffect(() => {
    if (!searchResponseLoading || !memoryName || !activeSearchQuery || mutations.searchPending) {
      return;
    }
    const generation = searchGenerationRef.current;
    const targetName = memoryName;
    const targetQuery = activeSearchQuery;
    const timer = window.setTimeout(() => {
      if (!isCurrentSearchRequestRef.current(generation, targetName)) {
        return;
      }
      void retryActiveSearchRef.current(targetQuery, generation, targetName);
    }, MEMORY_LOADING_POLL_MS);
    return () => window.clearTimeout(timer);
  }, [activeSearchQuery, memoryName, mutations.searchPending, searchData, searchResponseLoading]);

  const refresh = async () => {
    if (!memoryName) return;
    if (activeSearchQuery) {
      const generation = searchGenerationRef.current;
      const targetName = memoryName;
      if (!(await ensureReady())) return;
      if (!isCurrentSearchRequest(generation, targetName)) return;
      await mutations.retryActiveSearch(activeSearchQuery, generation, targetName);
      return;
    }
    if (!(await ensureReady())) return;
    if (listEnabledFor !== memoryName) {
      // Enabling the query triggers the first window fetch.
      setListEnabledFor(memoryName);
      return;
    }
    void queryClient.invalidateQueries({ queryKey: memoryQueryRoot(memoryName) });
  };

  return {
    add: mutations.add,
    addAsCanon,
    addPending: mutations.addPending,
    awakenMemory: mutations.awakenMemory,
    awakenPending: mutations.awakenPending,
    closeDependencyDialog: () => {
      if (!memoryDepInstalling) {
        setMemoryDepOpen(false);
        setMemoryDepTask(null);
      }
    },
    closeLoadingDialog: () => setMem0LoadingOpen(false),
    activeSearchQuery,
    clearSearch,
    clearSelection,
    data: pagedData,
    deleteMemories: mutations.deleteMemories,
    deleteMemory: mutations.deleteMemory,
    deleteManyPending: mutations.deleteManyPending,
    deletePending: mutations.deletePending,
    depError,
    depInstalling: memoryDepInstalling,
    dependencyDialogOpen: memoryDepOpen,
    dependencyTask: memoryDepTask,
    error: mutations.searchError ?? query.error,
    ensureReady,
    exportMemories: mutations.exportMemories,
    exportPending: mutations.exportPending,
    installDependency,
    isChecking: mem0Checking,
    isError: query.isError || mutations.searchIsError || !!depError,
    isFetched: query.isFetched || Boolean(searchData),
    isFetching: query.isFetching || mutations.searchPending,
    isLoading: query.isLoading || (!searching && listWindowPending) || responseLoading,
    loadedCount: loadedMemories.length,
    loadingDialogOpen: mem0LoadingOpen,
    loadingMessage: mem0LoadingMessage,
    loadingTask: mem0Task,
    memoryInput,
    memoryPage,
    memoryTotalPages,
    pinMemory: mutations.pinMemory,
    pinPending: mutations.pinPending,
    refresh,
    search: () => mutations.runSearch(searchInput),
    searchInput,
    searchPending: mutations.searchPending,
    selectAllVisible,
    selectedIds,
    setAddAsCanon,
    setManySelected,
    setMemoryInput,
    setMemoryPage,
    setSearchInput,
    toggleSelected,
    totalVisibleCount: totalCount,
  };
}
