import { useI18n } from "../i18n";
import { Dialog } from "./Dialog";
import { RegionScreenshotWorkspace } from "./RegionScreenshotWorkspace";
import type { RegionScreenshotConfirmMeta } from "./useRegionScreenshot";

export interface RegionScreenshotDialogProps {
  externalStream?: MediaStream | null;
  filenamePrefix?: string;
  maxBytes?: number;
  maxOutputSide?: number;
  onClose: () => void;
  onConfirm: (file: File, meta: RegionScreenshotConfirmMeta) => void;
  open: boolean;
  title?: string;
}

export function RegionScreenshotDialog({
  externalStream,
  filenamePrefix,
  maxBytes,
  maxOutputSide,
  onClose,
  onConfirm,
  open,
  title,
}: RegionScreenshotDialogProps) {
  const { t } = useI18n();

  if (!open) {
    return null;
  }

  return (
    <Dialog
      bodyClassName="region-screenshot-dialog__body"
      className="region-screenshot-dialog"
      closeLabel={t("common.close")}
      onClose={onClose}
      open={open}
      title={title ?? t("screenshot.title")}
      trapFocus
    >
      <RegionScreenshotWorkspace
        externalStream={externalStream}
        filenamePrefix={filenamePrefix}
        maxBytes={maxBytes}
        maxOutputSide={maxOutputSide}
        onClose={onClose}
        onConfirm={onConfirm}
        open={open}
      />
    </Dialog>
  );
}
