import { Check, Lock } from "lucide-react";

import { useOptionalI18n } from "../i18n";
import "./BatchManageCards.css";

export interface BatchManageCard {
  color?: string;
  /** Read out for the small lock shown on rows that a delete leaves out. */
  lockedLabel?: string;
  name: string;
  summary: string;
}

interface BatchManageCardsProps<T> {
  card: (row: T) => BatchManageCard;
  disabled: boolean;
  failedKeys: ReadonlySet<string>;
  getRowKey: (row: T) => string;
  label: string;
  onToggle: (key: string) => void;
  rowLabel: (row: T) => string;
  rows: readonly T[];
  selectedKeys: ReadonlySet<string>;
}

/** The rows of a batch window on a phone: one card each, and a tap anywhere on it ticks it. */
export function BatchManageCards<T>({
  card,
  disabled,
  failedKeys,
  getRowKey,
  label,
  onToggle,
  rowLabel,
  rows,
  selectedKeys,
}: BatchManageCardsProps<T>) {
  const { t } = useOptionalI18n();

  return (
    <ul aria-label={label} className="batch-manage-cards">
      {rows.map((row) => {
        const key = getRowKey(row);
        const { color, lockedLabel, name, summary } = card(row);
        const failedLabel = failedKeys.has(key) ? t("common.batchItemFailed") : "";
        return (
          <li key={key}>
            <button
              aria-checked={selectedKeys.has(key)}
              aria-description={[failedLabel, summary, lockedLabel].filter(Boolean).join(", ")}
              aria-label={rowLabel(row)}
              className="batch-manage-card"
              disabled={disabled}
              onClick={() => onToggle(key)}
              role="checkbox"
              type="button"
            >
              {color ? <span aria-hidden className="batch-manage-card__dot" style={{ background: color }} /> : null}
              <span className="batch-manage-card__text">
                <strong className="batch-manage-card__name">{name}</strong>
                <span className="batch-manage-card__summary">
                  {failedLabel ? <span className="batch-manage-failed">{failedLabel}</span> : null}
                  {summary}
                </span>
              </span>
              {lockedLabel ? (
                <span aria-label={lockedLabel} className="batch-manage-card__lock" role="img">
                  <Lock aria-hidden />
                </span>
              ) : null}
              <span aria-hidden className="batch-manage-card__tick">
                <Check />
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
