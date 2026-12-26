import { useEffect, useRef, type ReactNode } from "react";

import { useOptionalI18n } from "../i18n";
import "./BatchManageTable.css";
import "./Checkbox.css";

export interface BatchManageColumn<T> {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  primary?: boolean;
  align?: "left" | "center" | "right";
  width?: string;
  className?: string;
}

interface BatchManageTableProps<T> {
  allSelected: boolean;
  columns: ReadonlyArray<BatchManageColumn<T>>;
  disabled: boolean;
  failedKeys: ReadonlySet<string>;
  getRowKey: (row: T) => string;
  onToggle: (key: string) => void;
  onToggleAll: () => void;
  rowLabel: (row: T) => string;
  rows: readonly T[];
  selectAllDisabled: boolean;
  selectAllLabel: string;
  selectedKeys: ReadonlySet<string>;
  someSelected: boolean;
}

/** The rows of a batch window on a wide screen. */
export function BatchManageTable<T>({
  allSelected,
  columns,
  disabled,
  failedKeys,
  getRowKey,
  onToggle,
  onToggleAll,
  rowLabel,
  rows,
  selectAllDisabled,
  selectAllLabel,
  selectedKeys,
  someSelected,
}: BatchManageTableProps<T>) {
  const { t } = useOptionalI18n();
  const selectAllRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someSelected;
    }
  }, [someSelected]);

  return (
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
              <label className="batch-manage-checkbox">
                <input
                  aria-label={selectAllLabel}
                  checked={allSelected}
                  className="ui-checkbox"
                  disabled={selectAllDisabled}
                  onChange={onToggleAll}
                  ref={selectAllRef}
                  type="checkbox"
                />
              </label>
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
          {rows.map((row) => {
            const key = getRowKey(row);
            const checked = selectedKeys.has(key);
            return (
              <tr
                aria-selected={checked}
                className="batch-manage-table__row"
                key={key}
                onClick={(event) => {
                  const target = event.target as HTMLElement;
                  if (!target.closest("input, button, a, select, textarea, label")) {
                    onToggle(key);
                  }
                }}
              >
                <td className="batch-manage-table__cell batch-manage-table__cell--check">
                  <label className="batch-manage-checkbox">
                    <input
                      aria-label={rowLabel(row)}
                      checked={checked}
                      className="ui-checkbox"
                      disabled={disabled}
                      onChange={() => onToggle(key)}
                      type="checkbox"
                    />
                  </label>
                </td>
                {columns.map((column) => (
                  <td
                    className={[
                      "batch-manage-table__cell",
                      column.primary ? "batch-manage-table__cell--primary" : "",
                      column.align ? `batch-manage-table__align-${column.align}` : "",
                      column.className ?? "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    key={column.key}
                  >
                    <div className="batch-manage-table__cell-value">
                      {column.render(row)}
                      {column.primary && failedKeys.has(key) ? (
                        <span className="batch-manage-failed">{t("common.batchItemFailed")}</span>
                      ) : null}
                    </div>
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
