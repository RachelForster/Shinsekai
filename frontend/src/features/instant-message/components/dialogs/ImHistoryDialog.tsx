import { useMemo, useState } from "react";
import { Copy, RotateCcw, Search, Square, Volume2 } from "lucide-react";

import { useI18n } from "../../../../shared/i18n";
import { getMessageAltText, getMessageVoiceSegment } from "../../../../shared/platform/slices/imSegments";
import type { ImMessage } from "../../../../shared/platform/types";
import { Button, Dialog, TextInput } from "../../../../shared/ui";

export interface ImHistoryDialogProps {
  messages: readonly ImMessage[];
  onClose: () => void;
  onCopyAll: () => void;
  onRevertBeforeSeq: (seq: number) => void;
  onToggleVoice: (voiceId: string) => void;
  open: boolean;
  playingVoiceId: string | null;
  userDisplayName: string;
}

export function ImHistoryDialog({
  messages,
  onClose,
  onCopyAll,
  onRevertBeforeSeq,
  onToggleVoice,
  open,
  playingVoiceId,
  userDisplayName,
}: ImHistoryDialogProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");

  const normalizedQuery = query.trim().toLowerCase();
  const rows = useMemo(() => {
    return messages
      .filter((msg) => {
        if (!normalizedQuery) return true;
        return (
          String(msg.sender ?? "")
            .toLowerCase()
            .includes(normalizedQuery) || getMessageAltText(msg).toLowerCase().includes(normalizedQuery)
        );
      })
      .map((msg) => ({
        altText: getMessageAltText(msg),
        localTime: msg.createdAt
          ? new Date(msg.createdAt).toLocaleString([], {
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
              month: "numeric",
            })
          : "",
        msg,
        speaker: msg.sender || (msg.role === "user" ? userDisplayName || "User" : "Assistant"),
        voiceId: getMessageVoiceSegment(msg)?.data.file_id ?? "",
      }));
  }, [messages, normalizedQuery, userDisplayName]);

  return (
    <Dialog
      className="im-history-dialog"
      closeLabel={t("common.close")}
      footer={
        messages.length > 0 ? (
          <Button icon={<Copy aria-hidden className="button__icon" />} onClick={onCopyAll}>
            {t("im.history.copyAll")}
          </Button>
        ) : undefined
      }
      onClose={onClose}
      open={open}
      title={t("chat.history.title")}
    >
      <div className="im-history-dialog__search">
        <Search aria-hidden size={15} />
        <TextInput
          aria-label={t("im.history.searchPlaceholder")}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("im.history.searchPlaceholder")}
          value={query}
        />
      </div>

      {rows.length === 0 ? (
        <p className="im-history-dialog__status">{t("im.history.empty")}</p>
      ) : (
        <div className="im-history-dialog__list">
          {rows.map(({ altText, localTime, msg, speaker, voiceId }) => {
            const voicePlaying = Boolean(voiceId && playingVoiceId === voiceId);
            return (
              <article className="im-history-dialog__row" key={msg.id}>
                <header className="im-history-dialog__row-head">
                  <strong>{speaker}</strong>
                  <span>{localTime}</span>
                </header>
                <p className="im-history-dialog__row-body">{altText}</p>
                {voiceId || msg.role === "user" ? (
                  <div className="im-history-dialog__row-actions">
                    {voiceId ? (
                      <Button
                        icon={
                          voicePlaying ? (
                            <Square aria-hidden className="button__icon" />
                          ) : (
                            <Volume2 aria-hidden className="button__icon" />
                          )
                        }
                        onClick={() => onToggleVoice(voiceId)}
                      >
                        {t(voicePlaying ? "im.thread.stopVoice" : "im.thread.playVoice")}
                      </Button>
                    ) : null}
                    {msg.role === "user" ? (
                      <Button
                        icon={<RotateCcw aria-hidden className="button__icon" />}
                        onClick={() => onRevertBeforeSeq(msg.seq)}
                      >
                        {t("im.history.revert")}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </Dialog>
  );
}
