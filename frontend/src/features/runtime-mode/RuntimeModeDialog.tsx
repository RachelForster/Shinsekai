import { useEffect, useState } from "react";

import { useOptionalI18n } from "../../shared/i18n";
import { isRemotePcActive, RUNTIME_MODE_CHANGE_EVENT } from "../../shared/platform/runtimeTarget";
import { Button, Dialog } from "../../shared/ui";
import { RemotePcConnectionTab } from "./RemotePcConnectionTab";
import "./RuntimeModeDialog.css";

interface RuntimeModeDialogProps {
  open: boolean;
  onClose: () => void;
  initialTransport?: "p2p" | "lan";
}

export function RuntimeModeDialog({ open, onClose, initialTransport }: RuntimeModeDialogProps) {
  const { t } = useOptionalI18n();
  const [remoteActive, setRemoteActive] = useState(() => isRemotePcActive());

  useEffect(() => {
    const sync = () => setRemoteActive(isRemotePcActive());
    sync();
    window.addEventListener(RUNTIME_MODE_CHANGE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(RUNTIME_MODE_CHANGE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [open]);

  return (
    <Dialog
      bodyClassName="runtime-mode-dialog__body"
      className="runtime-mode-dialog"
      closeLabel={t("ops.runtime.close")}
      footer={
        <div className="runtime-mode-dialog__footer">
          <Button onClick={onClose} type="button" variant="primary">
            {t("ops.runtime.done")}
          </Button>
        </div>
      }
      onClose={onClose}
      open={open}
      title={remoteActive ? t("ops.runtime.tabRemoteActive") : t("ops.runtime.tabRemoteIdle")}
    >
      <RemotePcConnectionTab initialTransport={initialTransport} />
    </Dialog>
  );
}
