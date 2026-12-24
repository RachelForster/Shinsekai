import { RegionScreenshotDialog, type InitialDisplayCapture } from "../../../shared/ui";

export interface ChatScreenshotDialogProps {
  externalStream?: MediaStream | null;
  initialCapture?: InitialDisplayCapture | null;
  onClose: () => void;
  onConfirm: (file: File) => void;
  open: boolean;
}

export function ChatScreenshotDialog({
  externalStream = null,
  initialCapture = null,
  onClose,
  onConfirm,
  open,
}: ChatScreenshotDialogProps) {
  if (!open) {
    return null;
  }

  return (
    <RegionScreenshotDialog
      externalStream={externalStream}
      initialCapture={initialCapture}
      onClose={onClose}
      onConfirm={(file) => onConfirm(file)}
      open={open}
    />
  );
}
