import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Download, Search, Trash2, X } from "lucide-react";

import "./BatchManageDialog.css";
import "./Checkbox.css";
import { AsyncButton, Button } from "./Button";
import { AlertDialog, Dialog } from "./Dialog";
import { EmptyState } from "./EmptyState";

export interface BatchManageColumn<T> {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  mobileLabel?: ReactNode;
  mobileFullWidth?: boolean;
  primary?: boolean;
  align?: "left" | "center" | "right";
  width?: string;
  className?: string;
}

export interface BatchSequenceResult<T> {
  succeeded: T[];
  failed: Array<{ item: T; error: unknown }>;
}

export async function runBatchSequence<T>(
  items: readonly T[],
  task: (item: T) => Promise<unknown>,
): Promise<BatchSequenceResult<T>> {
  const succeeded: T[] = [];
  const failed: Array<{ item: T; error: unknown }> = [];
  for (const item of items) {
    try {
      await task(item);
      succeeded.push(item);
    } catch (error) {
      failed.push({ item, error });
    }
  }
  return { failed, succeeded };
}

export interface BatchManageDialogProps<T> {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  rows: readonly T[];
  getRowKey: (row: T) => string;
  getRowSearchText?: (row: T) => string;
  getRowLabel?: (row: T) => string;
  columns: ReadonlyArray<BatchManageColumn<T>>;
  isRowDeleteDisabled?: (row: T) => boolean;
  onBatchDelete: (rows: T[]) => Promise<readonly string[] | void> | void;
  onBatchExport: (rows: T[]) => Promise<void> | void;
  deletePending?: boolean;
  exportPending?: boolean;
  emptyTitle: string;
  emptyBody?: string;
  noResultsTitle?: string;
  noResultsBody?: string;
  searchPlaceholder?: string;
  clearSearchLabel?: string;
  closeLabel: string;
  cancelLabel: string;
  selectAllLabel: string;
  clearSelectionLabel: string;
  rowSelectLabel: (row: T) => string;
  selectedCountLabel: (count: number, total: number) => string;
  exportLabel: (count: number) => string;
  deleteLabel: (count: number) => string;
  deleteConfirmTitle: (count: number) => string;
  deleteConfirmBody: (rows: T[]) => string;
  deleteConfirmLabel: string;
  protectedNote?: (count: number) => string;
}

export function BatchManageDialog<T>({
  cancelLabel,
  clearSearchLabel = "Clear",
  clearSelectionLabel,
  closeLabel,
  columns,
  deleteConfirmBody,
  deleteConfirmLabel,
  deleteConfirmTitle,
  deleteLabel,
  deletePending = false,
  description,
  emptyBody,
  emptyTitle,
  exportLabel,
  exportPending = false,
  getRowKey,
  getRowSearchText,
  isRowDeleteDisabled,
  noResultsBody,
  noResultsTitle,
  onBatchDelete,
  onBatchExport,
  onClose,
  open,
  protectedNote,
  rowSelectLabel,
  rows,
  searchPlaceholder,
  selectAllLabel,
  selectedCountLabel,
  title,
}: BatchManageDialogProps<T>) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [localDeletePending, setLocalDeletePending] = useState(false);
  const [localExportPending, setLocalExportPending] = useState(false);
  const selectAllRef = useRef<HTMLInputElement | null>(null);

  const isDeleting = deletePending || localDeletePending;
  const isExporting = exportPending || localExportPending;
  const isBusy = isDeleting || isExporting;

  useEffect(() => {
    if (!open) {
      setSearchQuery("");
      setSelectedKeys(new Set());
      setConfirmDeleteOpen(false);
      setLocalDeletePending(false);
      setLocalExportPending(false);
    }
  }, [open]);

  const rowKeySet = useMemo(() => new Set(rows.map((row) => getRowKey(row))), [getRowKey, rows]);

  const filteredRows = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query || !getRowSearchText) {
      return rows;
    }
    return rows.filter((row) => getRowSearchText(row).toLowerCase().includes(query));
  }, [getRowSearchText, rows, searchQuery]);

  const selectedRows = useMemo(
    () => rows.filter((row) => selectedKeys.has(getRowKey(row)) && rowKeySet.has(getRowKey(row))),
    [getRowKey, rowKeySet, rows, selectedKeys],
  );

  const deletableSelectedRows = useMemo(
    () => (isRowDeleteDisabled ? selectedRows.filter((row) => !isRowDeleteDisabled(row)) : selectedRows),
    [isRowDeleteDisabled, selectedRows],
  );

  const protectedSelectedCount = selectedRows.length - deletableSelectedRows.length;

  const filteredSelectedCount = useMemo(
    () => filteredRows.reduce((count, row) => count + (selectedKeys.has(getRowKey(row)) ? 1 : 0), 0),
    [filteredRows, getRowKey, selectedKeys],
  );

  const allFilteredSelected = filteredRows.length > 0 && filteredSelectedCount === filteredRows.length;
  const someFilteredSelected = filteredSelectedCount > 0 && filteredSelectedCount < filteredRows.length;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someFilteredSelected;
    }
  }, [someFilteredSelected]);

  const toggleRow = (key: string) => {
    if (isBusy) {
      return;
    }
    setSelectedKeys((current) => {
      const next = new Set(current);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const toggleAllFiltered = () => {
    if (isBusy || filteredRows.length === 0) {
      return;
    }
    setSelectedKeys((current) => {
      const next = new Set(current);
      if (allFilteredSelected) {
        for (const row of filteredRows) {
          next.delete(getRowKey(row));
        }
      } else {
        for (const row of filteredRows) {
          next.add(getRowKey(row));
        }
      }
      return next;
    });
  };

  const clearSelection = () => {
    if (isBusy) {
      return;
    }
    setSelectedKeys(new Set());
  };

  const handleExport = async () => {
    if (isBusy || selectedRows.length === 0) {
      return;
    }
    setLocalExportPending(true);
    try {
      await onBatchExport(selectedRows);
    } finally {
      setLocalExportPending(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (isBusy || deletableSelectedRows.length === 0) {
      setConfirmDeleteOpen(false);
      return;
    }
    setLocalDeletePending(true);
    try {
      const removedKeys = await onBatchDelete(deletableSelectedRows);
      const keysToRemove = new Set(
        Array.isArray(removedKeys) ? removedKeys : deletableSelectedRows.map((row) => getRowKey(row)),
      );
      setSelectedKeys((current) => {
        const next = new Set(current);
        for (const key of keysToRemove) {
          next.delete(key);
        }
        return next;
      });
      setConfirmDeleteOpen(false);
    } finally {
      setLocalDeletePending(false);
    }
  };

  const showSearch = Boolean(getRowSearchText) && rows.length > 0;

  return (
    <>
      <Dialog
        bodyClassName="batch-manage-dialog__body"
        className="batch-manage-dialog"
        closeLabel={closeLabel}
        closeOnBackdrop={!isBusy}
        dismissible={!isBusy}
        footer={
          <div className="batch-manage-dialog__footer">
            <span className="batch-manage-dialog__selection-meta" aria-live="polite">
              {selectedCountLabel(selectedRows.length, rows.length)}
            </span>
            <div className="batch-manage-dialog__footer-actions">
              <Button disabled={isBusy} onClick={onClose} variant="ghost">
                {closeLabel}
              </Button>
              <AsyncButton
                disabled={isDeleting || selectedRows.length === 0}
                icon={<Download aria-hidden className="button__icon" />}
                loading={isExporting}
                onClick={() => void handleExport()}
              >
                {exportLabel(selectedRows.length)}
              </AsyncButton>
              <AsyncButton
                disabled={isExporting || deletableSelectedRows.length === 0}
                icon={<Trash2 aria-hidden className="button__icon" />}
                loading={isDeleting}
                onClick={() => setConfirmDeleteOpen(true)}
                variant="danger"
              >
                {deleteLabel(deletableSelectedRows.length)}
              </AsyncButton>
            </div>
          </div>
        }
        onClose={onClose}
        open={open}
        title={title}
        trapFocus
      >
        {description ? <p className="batch-manage-dialog__description">{description}</p> : null}

        {rows.length > 0 ? (
          <div className="batch-manage-toolbar">
            {showSearch ? (
              <div className="batch-manage-toolbar__search">
                <Search aria-hidden className="batch-manage-toolbar__search-icon" />
                <input
                  aria-label={searchPlaceholder}
                  className="batch-manage-toolbar__search-input"
                  disabled={isBusy}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder={searchPlaceholder}
                  type="search"
                  value={searchQuery}
                />
                {searchQuery ? (
                  <button
                    aria-label={clearSearchLabel}
                    className="batch-manage-toolbar__clear-search"
                    disabled={isBusy}
                    onClick={() => setSearchQuery("")}
                    type="button"
                  >
                    <X aria-hidden size={14} />
                  </button>
                ) : null}
              </div>
            ) : null}
            <div className="batch-manage-toolbar__actions">
              <label className="batch-manage-select-all">
                <input
                  aria-label={selectAllLabel}
                  checked={allFilteredSelected}
                  className="ui-checkbox"
                  disabled={isBusy || filteredRows.length === 0}
                  onChange={toggleAllFiltered}
                  ref={selectAllRef}
                  type="checkbox"
                />
                <span>{selectAllLabel}</span>
              </label>
              {selectedRows.length > 0 ? (
                <Button disabled={isBusy} onClick={clearSelection} variant="ghost">
                  {clearSelectionLabel}
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        {protectedSelectedCount > 0 && protectedNote ? (
          <p className="batch-manage-dialog__notice" role="status">
            {protectedNote(protectedSelectedCount)}
          </p>
        ) : null}

        {rows.length === 0 ? (
          <EmptyState body={emptyBody} title={emptyTitle} />
        ) : filteredRows.length === 0 ? (
          <EmptyState body={noResultsBody} title={noResultsTitle ?? emptyTitle} />
        ) : (
          <div className="batch-manage-table-wrap">
            <table className="batch-manage-table">
              <colgroup>
                <col className="batch-manage-table__col-check" />
                {columns.map((column) => (
                  <col key={column.key} style={column.width ? { width: column.width } : undefined} />
                ))}
              </colgroup>
              <thead>
                <tr>
                  <th className="batch-manage-table__head-check" scope="col">
                    <span className="visually-hidden">{selectAllLabel}</span>
                  </th>
                  {columns.map((column) => (
                    <th
                      className={column.align ? `batch-manage-table__align-${column.align}` : undefined}
                      key={column.key}
                      scope="col"
                    >
                      {column.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((row) => {
                  const key = getRowKey(row);
                  const checked = selectedKeys.has(key);
                  return (
                    <tr
                      aria-selected={checked}
                      className="batch-manage-table__row"
                      key={key}
                      onClick={(event) => {
                        const target = event.target as HTMLElement;
                        if (target.closest("input, button, a, select, textarea, label")) {
                          return;
                        }
                        toggleRow(key);
                      }}
                    >
                      <td className="batch-manage-table__cell batch-manage-table__cell--check">
                        <label className="batch-manage-checkbox">
                          <input
                            aria-label={rowSelectLabel(row)}
                            checked={checked}
                            className="ui-checkbox"
                            disabled={isBusy}
                            onChange={() => toggleRow(key)}
                            type="checkbox"
                          />
                        </label>
                      </td>
                      {columns.map((column) => {
                        const cellClasses = [
                          "batch-manage-table__cell",
                          column.primary ? "batch-manage-table__cell--primary" : "batch-manage-table__cell--meta",
                          column.mobileFullWidth ? "batch-manage-table__cell--mobile-full" : "",
                          column.align ? `batch-manage-table__align-${column.align}` : "",
                          column.className ?? "",
                        ]
                          .filter(Boolean)
                          .join(" ");
                        const mobileLabel = column.mobileLabel ?? column.header;
                        return (
                          <td className={cellClasses} key={column.key}>
                            {!column.primary && mobileLabel ? (
                              <span aria-hidden className="batch-manage-table__mobile-label">
                                {mobileLabel}
                              </span>
                            ) : null}
                            <div className="batch-manage-table__cell-value">{column.render(row)}</div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Dialog>

      <AlertDialog
        body={deleteConfirmBody(deletableSelectedRows)}
        cancelLabel={cancelLabel}
        closeLabel={closeLabel}
        confirmLabel={deleteConfirmLabel}
        onCancel={() => {
          if (!isDeleting) {
            setConfirmDeleteOpen(false);
          }
        }}
        onConfirm={() => void handleConfirmDelete()}
        open={confirmDeleteOpen}
        pending={isDeleting}
        title={deleteConfirmTitle(deletableSelectedRows.length)}
        trapFocus
      />
    </>
  );
}
