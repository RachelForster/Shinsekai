import { useOptionalI18n } from "../../shared/i18n";
import { Dialog } from "../../shared/ui";
import { RemotePcConnectionTab } from "./RemotePcConnectionTab";
import "./RuntimeModeDialog.css";

interface RuntimeModeDialogProps {
  open: boolean;
  onClose: () => void;
  initialTransport?: "p2p" | "lan";
}

export function RuntimeModeDialog({ open, onClose, initialTransport }: RuntimeModeDialogProps) {
  const { t } = useOptionalI18n();
  return (
    <Dialog
      bodyClassName="runtime-mode-dialog__body"
      className="runtime-mode-dialog"
      closeLabel={t("ops.runtime.close")}
      onClose={onClose}
      open={open}
      title={t("ops.runtime.tabRemoteIdle")}
    >
      <RemotePcConnectionTab initialTransport={initialTransport} />
    </Dialog>
  );
}
