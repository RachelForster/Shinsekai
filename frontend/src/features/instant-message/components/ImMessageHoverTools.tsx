import { Check, Copy, Forward, ListChecks, Square, Volume2 } from "lucide-react";

import { useI18n } from "../../../shared/i18n";

export interface ImMessageHoverToolsProps {
  body: string;
  copied: boolean;
  isUser: boolean;
  isVoiceBubble: boolean;
  isVoicePlaying: boolean;
  onCopy: () => void;
  onEnterSelectionMode?: () => void;
  onForwardSingle?: () => void;
  onToggleVoice?: () => void;
  voiceId?: string;
}

export function ImMessageHoverTools({
  body,
  copied,
  isUser,
  isVoiceBubble,
  isVoicePlaying,
  onCopy,
  onEnterSelectionMode,
  onForwardSingle,
  onToggleVoice,
  voiceId,
}: ImMessageHoverToolsProps) {
  const { t } = useI18n();

  return (
    <div className="im-msg-row__hover-tools">
      {!isUser && voiceId && !isVoiceBubble && onToggleVoice ? (
        <button
          aria-label={t(isVoicePlaying ? "im.thread.stopVoice" : "im.thread.playVoice")}
          className="im-msg-row__mini-btn im-msg-row__mini-btn--visible"
          data-playing={isVoicePlaying ? "true" : "false"}
          onClick={onToggleVoice}
          title={t(isVoicePlaying ? "im.thread.stopVoice" : "im.thread.playVoice")}
          type="button"
        >
          {isVoicePlaying ? <Square aria-hidden size={12} /> : <Volume2 aria-hidden size={13} />}
        </button>
      ) : null}
      {body ? (
        <button
          aria-label={t("im.thread.copyMessage")}
          className="im-msg-row__mini-btn"
          onClick={onCopy}
          title={t("im.thread.copyMessage")}
          type="button"
        >
          {copied ? <Check aria-hidden size={13} /> : <Copy aria-hidden size={13} />}
        </button>
      ) : null}
      {onForwardSingle ? (
        <button
          aria-label={t("im.action.forward")}
          className="im-msg-row__mini-btn"
          onClick={onForwardSingle}
          title={t("im.action.forward")}
          type="button"
        >
          <Forward aria-hidden size={13} />
        </button>
      ) : null}
      {onEnterSelectionMode ? (
        <button
          aria-label={t("im.action.multiSelect")}
          className="im-msg-row__mini-btn"
          onClick={onEnterSelectionMode}
          title={t("im.action.multiSelect")}
          type="button"
        >
          <ListChecks aria-hidden size={13} />
        </button>
      ) : null}
    </div>
  );
}
