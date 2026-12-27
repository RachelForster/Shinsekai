import { useEffect, useMemo, useRef, useState } from "react";

import type { BatchRunControl } from "./batchSequence";

export type BatchRunResult = Promise<readonly string[] | void> | readonly string[] | void;

/** Works on the given rows and answers with the keys of the finished ones; without an answer all are finished. */
export type BatchRunner<T> = (rows: T[], control: BatchRunControl) => BatchRunResult;

interface BatchRun {
  action: "delete" | "export";
  done: number;
  stopping: boolean;
  total: number;
}

interface UseBatchManageOptions<T> {
  getRowKey: (row: T) => string;
  getRowSearchText?: (row: T) => string;
  isRowDeleteDisabled?: (row: T) => boolean;
  /** Set while something else in the page holds these rows, such as a rename that is being saved. */
  locked: boolean;
  open: boolean;
  rows: readonly T[];
  skipInSelectAll?: (row: T) => boolean;
}

/** What is searched, ticked and running in a batch window. */
export function useBatchManage<T>({
  getRowKey,
  getRowSearchText,
  isRowDeleteDisabled,
  locked,
  open,
  rows,
  skipInSelectAll,
}: UseBatchManageOptions<T>) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [failedKeys, setFailedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [run, setRun] = useState<BatchRun | null>(null);
  const stopRef = useRef<AbortController | null>(null);
  const isBusy = locked || run !== null;

  useEffect(() => {
    if (!open) {
      setSearchQuery("");
      setSelectedKeys(new Set());
      setFailedKeys(new Set());
    }
  }, [open]);

  const filteredRows = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return query && getRowSearchText ? rows.filter((row) => getRowSearchText(row).toLowerCase().includes(query)) : rows;
  }, [getRowSearchText, rows, searchQuery]);

  const selectedRows = useMemo(
    () => rows.filter((row) => selectedKeys.has(getRowKey(row))),
    [getRowKey, rows, selectedKeys],
  );
  const deletableRows = useMemo(
    () => (isRowDeleteDisabled ? selectedRows.filter((row) => !isRowDeleteDisabled(row)) : selectedRows),
    [isRowDeleteDisabled, selectedRows],
  );

  const selectAllKeys = useMemo(
    () => (skipInSelectAll ? filteredRows.filter((row) => !skipInSelectAll(row)) : filteredRows).map(getRowKey),
    [filteredRows, getRowKey, skipInSelectAll],
  );
  const tickedCount = selectAllKeys.filter((key) => selectedKeys.has(key)).length;
  const allSelected = selectAllKeys.length > 0 && tickedCount === selectAllKeys.length;

  const toggleRow = (key: string) => {
    if (isBusy) {
      return;
    }
    setSelectedKeys((current) => {
      const next = new Set(current);
      if (!next.delete(key)) {
        next.add(key);
      }
      return next;
    });
  };

  const toggleAll = () => {
    if (isBusy) {
      return;
    }
    setSelectedKeys((current) => {
      const next = new Set(current);
      for (const key of selectAllKeys) {
        if (allSelected) {
          next.delete(key);
        } else {
          next.add(key);
        }
      }
      return next;
    });
  };

  const clearSelection = () => {
    if (!isBusy) {
      setSelectedKeys(new Set());
    }
  };

  const start = async (action: BatchRun["action"], targets: T[], runner: BatchRunner<T>) => {
    if (isBusy || targets.length === 0) {
      return;
    }
    const stop = new AbortController();
    let done = 0;
    stopRef.current = stop;
    setFailedKeys(new Set());
    setRun({ action, done, stopping: false, total: targets.length });
    try {
      const answer = await runner(targets, {
        onProgress: (count) => {
          done = count;
          setRun((current) => current && { ...current, done: count });
        },
        signal: stop.signal,
      });
      const finished = new Set(answer ?? targets.map(getRowKey));
      // After an export only what was really exported stays ticked, so a delete right after it cannot take the rest.
      const staysTicked = (key: string) => finished.has(key) === (action === "export");
      setSelectedKeys((current) => new Set([...current].filter(staysTicked)));
      setFailedKeys(
        new Set(
          targets
            .slice(0, done)
            .map(getRowKey)
            .filter((key) => !finished.has(key)),
        ),
      );
    } finally {
      stopRef.current = null;
      setRun(null);
    }
  };

  const stop = () => {
    stopRef.current?.abort();
    setRun((current) => current && { ...current, stopping: true });
  };

  return {
    allSelected,
    clearSelection,
    deletableRows,
    failedKeys,
    filteredRows,
    isBusy,
    run,
    searchQuery,
    selectAllCount: selectAllKeys.length,
    selectedKeys,
    selectedRows,
    setSearchQuery,
    someSelected: tickedCount > 0 && !allSelected,
    start,
    stop,
    toggleAll,
    toggleRow,
  };
}
