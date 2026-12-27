import { ChartColumn } from "lucide-react";
import { lazy, Suspense, useState } from "react";

import { useI18n } from "../../shared/i18n";
import { Button, Dialog } from "../../shared/ui";
import "./ApiUsageDialog.css";

const UsageCostPanel = lazy(() =>
  import("../chat-stage/components/UsageCostPanel").then(({ UsageCostPanel }) => ({
    default: UsageCostPanel,
  })),
);

/** The usage and cost figures in a dialog. Nothing is loaded until it opens. */
export function ApiUsageDialog({ onClose, open }: { onClose: () => void; open: boolean }) {
  const { t } = useI18n();

  return (
    <Dialog
      className="api-usage-dialog"
      closeLabel={t("chat.usage.close")}
      closeOnBackdrop
      onClose={onClose}
      open={open}
      title={t("chat.usage.title")}
      trapFocus
    >
      <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
        <UsageCostPanel initialRange="today" showHeading={false} />
      </Suspense>
    </Dialog>
  );
}

/** The way to `ApiUsageDialog` from the page where the services are set up. On the phone the settings screen opens it. */
export function ApiUsageButton() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        aria-haspopup="dialog"
        icon={<ChartColumn aria-hidden className="button__icon" />}
        onClick={() => setOpen(true)}
      >
        {t("nav.apiUsage")}
      </Button>
      <ApiUsageDialog onClose={() => setOpen(false)} open={open} />
    </>
  );
}
