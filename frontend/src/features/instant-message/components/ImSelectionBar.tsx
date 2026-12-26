import { Copy, Forward, ListChecks, X } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import "./ImSelectionBar.css";

export interface ImSelectionBarProps {
  onCancel: () => void;
  onCopy: () => void;
  onForwardMerged: () => void;
  onForwardSingle: () => void;
  selectedCount: number;
}

export function ImSelectionBar({
  onCancel,
  onCopy,
  onForwardMerged,
  onForwardSingle,
  selectedCount,
}: ImSelectionBarProps) {
  const { t } = useI18n();
  const disabled = selectedCount === 0;

  return (
    <div aria-label={t("im.action.multiSelect")} className="im-selection-bar" role="toolbar">
      <div className="im-selection-bar__meta">
        <span className="im-selection-bar__count">
          {selectedCount > 0 ? t("im.select.selectedCount", { count: selectedCount }) : t("im.select.marqueeHint")}
        </span>
      </div>

      <div className="im-selection-bar__actions">
        <button className="im-selection-bar__action" disabled={disabled} onClick={onForwardSingle} type="button">
          <span className="im-selection-bar__circle">
            <Forward aria-hidden size={18} />
          </span>
          <span className="im-selection-bar__label">{t("im.select.forwardSingle")}</span>
        </button>

        <button className="im-selection-bar__action" disabled={disabled} onClick={onForwardMerged} type="button">
          <span className="im-selection-bar__circle">
            <ListChecks aria-hidden size={18} />
          </span>
          <span className="im-selection-bar__label">{t("im.select.forwardMerged")}</span>
        </button>

        <button className="im-selection-bar__action" disabled={disabled} onClick={onCopy} type="button">
          <span className="im-selection-bar__circle">
            <Copy aria-hidden size={18} />
          </span>
          <span className="im-selection-bar__label">{t("im.select.copy")}</span>
        </button>

        <button
          aria-label={t("im.select.cancel")}
          className="im-selection-bar__close"
          onClick={onCancel}
          title={t("im.select.cancel")}
          type="button"
        >
          <X aria-hidden size={18} />
        </button>
      </div>
    </div>
  );
}
