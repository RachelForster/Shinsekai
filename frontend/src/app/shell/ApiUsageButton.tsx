import { ChartColumn } from "lucide-react";
import { lazy, Suspense, useState } from "react";

import { useI18n } from "../../shared/i18n";
import { Dialog } from "../../shared/ui/Dialog";
import "./ApiUsageButton.css";

const UsageCostPanel = lazy(() =>
  import("../../features/chat-stage/components/UsageCostPanel").then(({ UsageCostPanel }) => ({
    default: UsageCostPanel,
  })),
);

export function ApiUsageButton({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const label = t("nav.apiUsage");

  return (
    <>
      <button
        aria-haspopup="dialog"
        aria-label={label}
        className={compact ? "m3-top-app-bar__usage" : "sidebar__link sidebar__link--button"}
        onClick={() => setOpen(true)}
        title={label}
        type="button"
      >
        <ChartColumn aria-hidden className={compact ? "icon-button__icon" : "sidebar__icon"} />
        {compact ? <span>{t("nav.totalUsage")}</span> : <span className="sidebar__link-label">{label}</span>}
      </button>
      <Dialog
        className="api-usage-dialog"
        closeLabel={t("chat.usage.close")}
        closeOnBackdrop
        onClose={() => setOpen(false)}
        open={open}
        title={t("chat.usage.title")}
        trapFocus
      >
        <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
          <UsageCostPanel initialRange="today" showHeading={false} />
        </Suspense>
      </Dialog>
    </>
  );
}
