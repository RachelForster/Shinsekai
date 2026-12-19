import { useMemo, useState } from "react";
import { Phone, PhoneOff, Video, Volume2, VolumeX } from "lucide-react";

import { Portrait, resolveSpritePortraitCrop } from "../../../../shared/components/Portrait";
import { useI18n } from "../../../../shared/i18n";
import type { Character, ImCallState } from "../../../../shared/platform/types";
import { Button, IconButton } from "../../../../shared/ui";
import { useRingtone } from "../../hooks/useRingtone";
import "./ImCallUi.css";

export interface ImIncomingCallModalProps {
  call: ImCallState;
  characters: readonly Character[];
  onAccept: () => void;
  onDecline: () => void;
}

export function ImIncomingCallModal({ call, characters, onAccept, onDecline }: ImIncomingCallModalProps) {
  const { t } = useI18n();
  const [ringMuted, setRingMuted] = useState(false);

  const isRinging = call.status === "ringing";
  useRingtone(isRinging, ringMuted);

  const callerCharacter = useMemo(() => {
    const target = call.caller.trim().toLowerCase();
    return characters.find((char) => char.name.trim().toLowerCase() === target) ?? characters[0];
  }, [call.caller, characters]);

  if (!isRinging) {
    return null;
  }

  const isVideo = call.mode === "video";
  const callerName = call.caller || callerCharacter?.name || "";

  return (
    <aside
      aria-label={t("im.call.ringingBanner", { caller: callerName })}
      aria-live="assertive"
      className="im-incoming-call"
      role="alertdialog"
    >
      <div className="im-incoming-call__avatar-wrap">
        <span aria-hidden className="im-incoming-call__pulse" />
        <Portrait
          active={false}
          alt={callerName}
          className="im-incoming-call__avatar"
          crop={resolveSpritePortraitCrop(callerCharacter, 0)}
          name={callerName || "?"}
          path={callerCharacter?.sprites[0]?.path}
          shape="circle"
          size={58}
        />
      </div>

      <div className="im-incoming-call__info">
        <div className="im-incoming-call__title-row">
          <strong className="im-incoming-call__name">{callerName}</strong>
          <span className="im-incoming-call__badge">
            {isVideo ? <Video aria-hidden size={12} /> : <Phone aria-hidden size={12} />}
            <span>{t(isVideo ? "im.call.videoTitle" : "im.call.voiceTitle")}</span>
          </span>
        </div>
        <p className="im-incoming-call__subtitle">{t(isVideo ? "im.call.incomingVideo" : "im.call.incomingVoice")}</p>
        {call.reason ? <p className="im-incoming-call__reason">“{call.reason}”</p> : null}
      </div>

      <div className="im-incoming-call__actions">
        <IconButton
          aria-pressed={ringMuted}
          className="im-incoming-call__mute"
          label={t(ringMuted ? "im.call.unmuteRing" : "im.call.muteRing")}
          onClick={() => setRingMuted((muted) => !muted)}
        >
          {ringMuted ? <VolumeX aria-hidden size={15} /> : <Volume2 aria-hidden size={15} />}
        </IconButton>
        <Button
          className="im-call-btn im-call-btn--decline"
          icon={<PhoneOff aria-hidden className="button__icon" />}
          onClick={onDecline}
          variant="danger"
        >
          {t("im.call.decline")}
        </Button>
        <Button
          className="im-call-btn im-call-btn--accept"
          icon={
            isVideo ? <Video aria-hidden className="button__icon" /> : <Phone aria-hidden className="button__icon" />
          }
          onClick={onAccept}
          variant="primary"
        >
          {t("im.call.accept")}
        </Button>
      </div>
    </aside>
  );
}
