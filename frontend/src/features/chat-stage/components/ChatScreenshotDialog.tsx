import { useI18n } from "../../../shared/i18n";
import { RegionScreenshotWorkspace } from "../../../shared/ui";
import { ChatStageModal } from "./ChatStageModal";
import "./ChatScreenshotDialog.css";

export interface ChatScreenshotDialogProps {
  externalStream?: MediaStream | null;
  onClose: () => void;
  onConfirm: (file: File) => void;
  open: boolean;
}

export function ChatScreenshotDialog({ externalStream = null, onClose, onConfirm, open }: ChatScreenshotDialogProps) {
  const { t } = useI18n();

  if (!open) {
    return null;
  }

  return (
    <ChatStageModal
      backdropClassName="screenshot-capture-backdrop"
      closeLabel={t("common.close")}
      dialogClassName="screenshot-capture-dialog"
      dialogId="chat-stage-dialog-screenshot"
      labelledBy="screenshot-capture-dialog-title"
      onClose={onClose}
      open={open}
      title={t("screenshot.title")}
    >
      <div className="screenshot-capture__body">
        <RegionScreenshotWorkspace
          externalStream={externalStream}
          onClose={onClose}
          onConfirm={(file) => onConfirm(file)}
          open={open}
        />
      </div>
    </ChatStageModal>
  );
}
