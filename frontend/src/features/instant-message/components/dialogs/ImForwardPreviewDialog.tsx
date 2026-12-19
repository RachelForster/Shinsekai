import { useEffect, useState } from "react";
import { ChevronLeft } from "lucide-react";

import { useI18n } from "../../../../shared/i18n";
import type { ImForwardSegmentData } from "../../../../shared/platform/types";
import { Button, Dialog } from "../../../../shared/ui";
import { ImForwardCard } from "../ImForwardCard";
import "./ImForwardDialog.css";

export interface ImForwardPreviewDialogProps {
  data: ImForwardSegmentData | null;
  onClose: () => void;
}

export function ImForwardPreviewDialog({ data, onClose }: ImForwardPreviewDialogProps) {
  const { t } = useI18n();
  const [stack, setStack] = useState<ImForwardSegmentData[]>([]);

  useEffect(() => {
    setStack(data ? [data] : []);
  }, [data]);

  const current = stack.length > 0 ? stack[stack.length - 1] : data;
  const canGoBack = stack.length > 1;

  return (
    <Dialog
      className="im-forward-dialog"
      closeLabel={t("common.close")}
      footer={
        <div className="im-forward-dialog__footer">
          {canGoBack ? (
            <Button
              className="im-forward-dialog__back"
              onClick={() => setStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev))}
              variant="default"
            >
              <ChevronLeft aria-hidden size={14} />
              {t("common.back")}
            </Button>
          ) : null}
          <Button onClick={onClose}>{t("common.close")}</Button>
        </div>
      }
      onClose={onClose}
      open={Boolean(data)}
      title={current ? t("im.forward.cardTitle", { title: current.title }) : t("im.forward.previewTitle")}
    >
      <div className="im-forward-preview__list">
        {(current?.items ?? []).map((item, index) => (
          <div className="im-forward-preview__row" key={`${item.sender}:${index}`}>
            <div className="im-forward-preview__head">
              <strong>{item.sender}</strong>
              {item.created_at && item.created_at > 0 ? (
                <span>{new Date(item.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
              ) : null}
            </div>
            {item.forward ? (
              <ImForwardCard data={item.forward} nested onOpen={(child) => setStack((prev) => [...prev, child])} />
            ) : (
              <p className="im-forward-preview__text">{item.text}</p>
            )}
          </div>
        ))}
      </div>
    </Dialog>
  );
}
