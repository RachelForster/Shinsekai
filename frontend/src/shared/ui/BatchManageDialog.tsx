import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Download, ListChecks, Search, Square, Trash2, X } from "lucide-react";

import { DEFAULT_CHARACTER_COLOR } from "../constants";
import { useDismissOnBack } from "../hooks/useDismissOnBack";
import { useIsPhoneViewport } from "../hooks/useIsPhoneViewport";
import { useOptionalI18n } from "../i18n";
import { BatchManageCards, type BatchManageCard } from "./BatchManageCards";
import { BatchManageTable, type BatchManageColumn } from "./BatchManageTable";
import { AsyncButton, Button } from "./Button";
import { AlertDialog, Dialog } from "./Dialog";
import { EmptyState } from "./EmptyState";
import { IconButton } from "./IconButton";
import { useBatchManage, type BatchRunner } from "./useBatchManage";
import "./BatchManageDialog.css";

const SAFE_HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export function resolveSafeSwatchColor(color: string | undefined | null, fallback = DEFAULT_CHARACTER_COLOR): string {
  const trimmed = String(color ?? "").trim();
  return SAFE_HEX_COLOR_PATTERN.test(trimmed) ? trimmed : fallback;
}

export interface BatchManageDialogProps<T> {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  rows: readonly T[];
  getRowKey: (row: T) => string;
  getRowSearchText?: (row: T) => string;
  /** What a phone shows for a row, as a card in place of the table. */
  card: (row: T) => BatchManageCard;
  columns: ReadonlyArray<BatchManageColumn<T>>;
  isRowDeleteDisabled?: (row: T) => boolean;
  onBatchDelete: BatchRunner<T>;
  /** Left out where the app cannot write files the user can reach; there is no export button then. */
  onBatchExport?: BatchRunner<T>;
  deletePending?: boolean;
  /** Rows that "select all" leaves out; they can still be ticked one by one. */
  skipInSelectAll?: (row: T) => boolean;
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

/** Ticks several rows to export or delete them: a table on a wide screen, a full page of cards on a phone. */
export function BatchManageDialog<T>({
  cancelLabel,
  card,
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
  skipInSelectAll,
  title,
}: BatchManageDialogProps<T>) {
  const { t } = useOptionalI18n();
  const isPhone = useIsPhoneViewport();
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [phoneSearchOpen, setPhoneSearchOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const batch = useBatchManage({
    getRowKey,
    getRowSearchText,
    isRowDeleteDisabled,
    locked: deletePending,
    open,
    rows,
    skipInSelectAll,
  });
  const { deletableRows, isBusy, run, searchQuery, selectedRows } = batch;
  const protectedCount = selectedRows.length - deletableRows.length;

  // While a run is going the window stays, and the phone's back button must not take the page away under it.
  useDismissOnBack(open && isBusy, () => undefined);

  useEffect(() => {
    if (!open) {
      setConfirmDeleteOpen(false);
      setPhoneSearchOpen(false);
    }
  }, [open]);

  const canSearch = Boolean(getRowSearchText) && rows.length > 0;
  const allSelectedLabel = batch.allSelected ? clearSelectionLabel : selectAllLabel;

  const search =
    canSearch && (!isPhone || phoneSearchOpen) ? (
      <div className="batch-manage-search">
        <Search aria-hidden className="batch-manage-search__icon" />
        <input
          aria-label={searchPlaceholder}
          autoFocus={isPhone}
          className="batch-manage-search__input"
          disabled={isBusy}
          onChange={(event) => batch.setSearchQuery(event.target.value)}
          placeholder={searchPlaceholder}
          ref={searchRef}
          type="search"
          value={searchQuery}
        />
        {searchQuery ? (
          <button
            aria-label={clearSearchLabel}
            className="batch-manage-search__clear"
            disabled={isBusy}
            onClick={() => {
              batch.setSearchQuery("");
              searchRef.current?.focus();
            }}
            type="button"
          >
            <X aria-hidden size={14} />
          </button>
        ) : null}
      </div>
    ) : null;

  let list: ReactNode;
  if (rows.length === 0) {
    list = <EmptyState body={emptyBody} title={emptyTitle} />;
  } else if (batch.filteredRows.length === 0) {
    list = <EmptyState body={noResultsBody} title={noResultsTitle ?? emptyTitle} />;
  } else if (isPhone) {
    list = (
      <BatchManageCards
        card={card}
        disabled={isBusy}
        failedKeys={batch.failedKeys}
        getRowKey={getRowKey}
        label={title}
        onToggle={batch.toggleRow}
        rowLabel={rowSelectLabel}
        rows={batch.filteredRows}
        selectedKeys={batch.selectedKeys}
      />
    );
  } else {
    list = (
      <BatchManageTable
        allSelected={batch.allSelected}
        columns={columns}
        disabled={isBusy}
        failedKeys={batch.failedKeys}
        getRowKey={getRowKey}
        onToggle={batch.toggleRow}
        onToggleAll={batch.toggleAll}
        rowLabel={rowSelectLabel}
        rows={batch.filteredRows}
        selectAllDisabled={isBusy || batch.selectAllCount === 0}
        selectAllLabel={selectAllLabel}
        selectedKeys={batch.selectedKeys}
        someSelected={batch.someSelected}
      />
    );
  }

  const footer = run ? (
    <div className="batch-manage-dialog__footer">
      <span aria-live="polite" className="batch-manage-dialog__meta" role="status">
        {t(run.action === "export" ? "common.batchExporting" : "common.batchDeleting", {
          done: run.done,
          total: run.total,
        })}
      </span>
      <div className="batch-manage-dialog__actions">
        <Button disabled={run.stopping} icon={<Square aria-hidden className="button__icon" />} onClick={batch.stop}>
          {t(run.stopping ? "common.batchStopping" : "common.batchStop")}
        </Button>
      </div>
    </div>
  ) : (
    <div className="batch-manage-dialog__footer">
      <div className="batch-manage-dialog__meta">
        <span aria-live="polite">{selectedCountLabel(selectedRows.length, rows.length)}</span>
        {selectedRows.length > 0 ? (
          <button className="batch-manage-dialog__clear" disabled={isBusy} onClick={batch.clearSelection} type="button">
            {clearSelectionLabel}
          </button>
        ) : null}
      </div>
      <div className="batch-manage-dialog__actions">
        <Button className="batch-manage-dialog__close" disabled={isBusy} onClick={onClose} variant="ghost">
          {closeLabel}
        </Button>
        {onBatchExport ? (
          <Button
            disabled={isBusy || selectedRows.length === 0}
            icon={<Download aria-hidden className="button__icon" />}
            onClick={() => void batch.start("export", selectedRows, onBatchExport)}
          >
            {exportLabel(selectedRows.length)}
          </Button>
        ) : null}
        <AsyncButton
          disabled={isBusy || deletableRows.length === 0}
          icon={<Trash2 aria-hidden className="button__icon" />}
          loading={deletePending}
          onClick={() => setConfirmDeleteOpen(true)}
          variant="danger"
        >
          {deleteLabel(deletableRows.length)}
        </AsyncButton>
      </div>
    </div>
  );

  return (
    <>
      <Dialog
        bodyClassName="batch-manage-dialog__body"
        className={isPhone ? "batch-manage-dialog batch-manage-dialog--phone" : "batch-manage-dialog"}
        closeLabel={closeLabel}
        closeOnBackdrop={!isBusy && !confirmDeleteOpen}
        dismissible={!isBusy && !confirmDeleteOpen}
        footer={footer}
        headerActions={
          isPhone && canSearch ? (
            <>
              <IconButton
                aria-pressed={phoneSearchOpen}
                disabled={isBusy}
                label={searchPlaceholder ?? ""}
                onClick={() => {
                  setPhoneSearchOpen((current) => !current);
                  batch.setSearchQuery("");
                }}
              >
                <Search aria-hidden className="icon-button__icon" />
              </IconButton>
              <IconButton
                aria-pressed={batch.allSelected}
                disabled={isBusy || batch.selectAllCount === 0}
                label={allSelectedLabel}
                onClick={batch.toggleAll}
              >
                <ListChecks aria-hidden className="icon-button__icon" />
              </IconButton>
            </>
          ) : null
        }
        onClose={onClose}
        open={open}
        title={title}
        trapFocus={!confirmDeleteOpen}
      >
        {description && !isPhone ? <p className="batch-manage-dialog__description">{description}</p> : null}
        {search}
        {protectedCount > 0 && protectedNote ? (
          <p className="batch-manage-dialog__notice" role="status">
            {protectedNote(protectedCount)}
          </p>
        ) : null}
        {list}
      </Dialog>

      <AlertDialog
        body={deleteConfirmBody(deletableRows)}
        cancelLabel={cancelLabel}
        closeLabel={closeLabel}
        confirmLabel={deleteConfirmLabel}
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => {
          setConfirmDeleteOpen(false);
          void batch.start("delete", deletableRows, onBatchDelete);
        }}
        open={confirmDeleteOpen}
        title={deleteConfirmTitle(deletableRows.length)}
        trapFocus
      />
    </>
  );
}
