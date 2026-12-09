import { RegionScreenshotDialog } from "../../../shared/ui";

export interface ChatScreenshotDialogProps {
  externalStream?: MediaStream | null;
  onClose: () => void;
  onConfirm: (file: File) => void;
  open: boolean;
}

export function ChatScreenshotDialog({ externalStream = null, onClose, onConfirm, open }: ChatScreenshotDialogProps) {
  if (!open) {
    return null;
  }

  return (
    <RegionScreenshotDialog
      externalStream={externalStream}
      onClose={onClose}
      onConfirm={(file) => onConfirm(file)}
      open={open}
    />
  );
}
