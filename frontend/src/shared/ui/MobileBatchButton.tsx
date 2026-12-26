import { ListChecks } from "lucide-react";

import { useI18n } from "../i18n";
import { MobileTopBarSlot } from "./MobileTopBarSlot";
import "./MobileDetailBar.css";

/** The way from a phone's list into its batch window: a round button in the title bar. */
export function MobileBatchButton({ disabled, onClick }: { disabled?: boolean; onClick: () => void }) {
  const { t } = useI18n();
  return (
    <MobileTopBarSlot slot="end">
      <button
        aria-label={t("common.batchManage")}
        className="mobile-detail-bar__button"
        disabled={disabled}
        onClick={onClick}
        type="button"
      >
        <ListChecks aria-hidden />
      </button>
    </MobileTopBarSlot>
  );
}
