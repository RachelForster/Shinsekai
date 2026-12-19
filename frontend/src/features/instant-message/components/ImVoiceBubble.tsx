import { useState, type CSSProperties } from "react";
import { FileText, ChevronUp } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import { formatVoiceDurationSeconds } from "../model/callRecord";
import "./ImVoiceBubble.css";

export interface ImVoiceBubbleProps {
  body: string;
  durationMs?: number;
  isUser?: boolean;
  onMarkRead: (voiceId: string) => void;
  onToggleVoice: (voiceId: string) => void;
  playing: boolean;
  unread: boolean;
  voiceId: string;
}

export function ImVoiceBubble({
  body,
  durationMs,
  isUser = false,
  onMarkRead,
  onToggleVoice,
  playing,
  unread,
  voiceId,
}: ImVoiceBubbleProps) {
  const { t } = useI18n();
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const seconds = formatVoiceDurationSeconds(durationMs);

  const handlePlayClick = () => {
    onMarkRead(voiceId);
    onToggleVoice(voiceId);
  };

  return (
    <div
      className={`im-voice-bubble ${isUser ? "im-voice-bubble--user" : "im-voice-bubble--assistant"}`}
      data-playing={playing ? "true" : "false"}
      style={{ "--voice-sec": String(seconds) } as CSSProperties}
    >
      <div className="im-voice-bubble__top">
        <button
          aria-label={t("im.voice.ariaLabel", { seconds })}
          aria-pressed={playing}
          className="im-voice-bubble__pill"
          onClick={handlePlayClick}
          type="button"
        >
          <span aria-hidden className="im-voice-bubble__waves">
            <i />
            <i />
            <i />
          </span>
          <span className="im-voice-bubble__duration">{t("im.voice.seconds", { seconds })}</span>
        </button>

        {unread && !isUser ? (
          <span aria-label={t("im.voice.unread")} className="im-voice-bubble__unread" title={t("im.voice.unread")} />
        ) : null}

        {body ? (
          <button
            aria-expanded={transcriptOpen}
            className="im-voice-bubble__transcript-btn"
            onClick={() => setTranscriptOpen((open) => !open)}
            type="button"
          >
            {transcriptOpen ? <ChevronUp aria-hidden size={12} /> : <FileText aria-hidden size={12} />}
            <span>{t(transcriptOpen ? "im.voice.hideText" : "im.voice.toText")}</span>
          </button>
        ) : null}
      </div>

      {transcriptOpen && body ? <div className="im-voice-bubble__transcript">{body}</div> : null}
    </div>
  );
}
