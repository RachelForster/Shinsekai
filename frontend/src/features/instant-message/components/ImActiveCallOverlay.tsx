import { useEffect, useMemo, useState } from "react";
import {
  Camera,
  CameraOff,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Phone,
  PhoneOff,
  SkipForward,
  Video,
} from "lucide-react";

import { Portrait, resolveSpritePortraitCrop } from "../../../shared/components/Portrait";
import { useI18n } from "../../../shared/i18n";
import type { Character, ImCallMode, ImCallState, ImThreadSummary } from "../../../shared/platform/types";
import { Button, IconButton } from "../../../shared/ui";
import { formatCallDuration } from "../callRecord";
import "./ImCallUi.css";

export interface ImActiveCallOverlayProps {
  activeThread: ImThreadSummary | null;
  bindPreviewVideo: (node: HTMLVideoElement | null) => void;
  callState: ImCallState;
  cameraActive: boolean;
  cameraEnabled: boolean;
  cameraStarting: boolean;
  characters: readonly Character[];
  isSpeaking: boolean;
  micActive: boolean;
  minimized: boolean;
  onHangUp: () => void;
  onMinimizedChange: (next: boolean) => void;
  onSkipSpeech: () => void;
  onSwitchMode: (mode: ImCallMode) => void;
  onToggleMic: () => void;
  onToggleSelfCamera: () => void;
  outfitSelections?: Record<string, string>;
  subtitle: { speaker: string; text: string } | null;
}

export function ImActiveCallOverlay({
  activeThread,
  bindPreviewVideo,
  callState,
  cameraActive,
  cameraEnabled,
  cameraStarting,
  characters,
  isSpeaking,
  micActive,
  minimized,
  onHangUp,
  onMinimizedChange,
  onSkipSpeech,
  onSwitchMode,
  onToggleMic,
  onToggleSelfCamera,
  outfitSelections = {},
  subtitle,
}: ImActiveCallOverlayProps) {
  const { t } = useI18n();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const isActive = callState.status === "active";

  useEffect(() => {
    if (!isActive) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isActive, callState.answeredAtMs]);

  const participants = useMemo(() => {
    const names = activeThread?.characters?.length
      ? activeThread.characters
      : callState.caller
        ? [callState.caller]
        : [];
    return names.map(
      (name) => characters.find((char) => char.name === name) ?? { name, sprites: [] as Character["sprites"] },
    );
  }, [activeThread?.characters, callState.caller, characters]);

  if (!isActive) {
    return null;
  }

  const isVideo = callState.mode === "video";
  const anchorMs = callState.answeredAtMs ?? callState.startedAtMs ?? nowMs;
  const elapsedSec = Math.max(0, Math.floor((nowMs - anchorMs) / 1000));
  const durationLabel = formatCallDuration(elapsedSec);
  const callerName = callState.caller || participants[0]?.name || activeThread?.title || "";
  const subtitleSpeaker = subtitle?.speaker?.trim() || "";
  const subtitleText = subtitle?.text?.trim() || "";

  const resolveSpriteIndex = (member: Character | { name: string; sprites: Character["sprites"] }) => {
    const selectedGroup = outfitSelections[member.name];
    if (!selectedGroup) return 0;
    const matchedIdx = member.sprites.findIndex((s) => s.group === selectedGroup);
    return matchedIdx >= 0 ? matchedIdx : 0;
  };

  if (minimized) {
    return (
      <div className="im-call-pill" role="region" aria-label={t(isVideo ? "im.call.videoTitle" : "im.call.voiceTitle")}>
        <span className="im-call-pill__badge">
          {isVideo ? <Video aria-hidden size={14} /> : <Phone aria-hidden size={14} />}
          <span>{callerName}</span>
          <strong>
            {t(isVideo ? "im.call.minimizedVideo" : "im.call.minimizedVoice", { duration: durationLabel })}
          </strong>
        </span>
        <div className="im-call-pill__actions">
          <Button
            icon={<Maximize2 aria-hidden className="button__icon" />}
            onClick={() => onMinimizedChange(false)}
            variant="ghost"
          >
            {t("im.call.expand")}
          </Button>
          <Button icon={<PhoneOff aria-hidden className="button__icon" />} onClick={onHangUp} variant="danger">
            {t("im.call.hangup")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label={t(isVideo ? "im.call.videoTitle" : "im.call.voiceTitle")}
      className="im-call-overlay"
      data-mode={isVideo ? "video" : "voice"}
      role="dialog"
    >
      <header className="im-call-overlay__top">
        <div className="im-call-overlay__status">
          <span className="im-call-overlay__live-dot" aria-hidden />
          <span>{t(isVideo ? "im.call.videoTitle" : "im.call.voiceTitle")}</span>
          <span className="im-call-overlay__timer">{durationLabel}</span>
        </div>
        <IconButton label={t("im.call.minimize")} onClick={() => onMinimizedChange(true)}>
          <Minimize2 aria-hidden size={16} />
        </IconButton>
      </header>

      {isVideo ? (
        <div className="im-call-stage">
          <div className="im-call-stage__fallback-portraits">
            {participants.slice(0, 4).map((member) => {
              const charObj = "sprites" in member ? (member as Character) : undefined;
              const spriteIdx = resolveSpriteIndex(member);
              const speakingThis = isSpeaking && (!subtitleSpeaker || subtitleSpeaker === member.name);
              return (
                <div
                  className="im-call-voice-stage__member"
                  data-speaking={speakingThis ? "true" : "false"}
                  key={member.name}
                >
                  <div className="im-call-voice-stage__ring" aria-hidden />
                  <Portrait
                    active={speakingThis}
                    alt={member.name}
                    crop={resolveSpritePortraitCrop(charObj, spriteIdx)}
                    name={member.name}
                    path={charObj?.sprites?.[spriteIdx]?.path}
                    shape="circle"
                    size={participants.length > 1 ? 84 : 112}
                  />
                  <span className="im-call-voice-stage__name">{member.name}</span>
                </div>
              );
            })}
          </div>

          {cameraActive || cameraStarting ? (
            <div className="im-call-stage__self-pip" data-camera-off={cameraEnabled ? "false" : "true"}>
              {cameraEnabled ? (
                <video autoPlay muted playsInline ref={bindPreviewVideo} />
              ) : (
                <span>{t("im.call.selfCameraOff")}</span>
              )}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="im-call-voice-stage">
          <div className="im-call-voice-stage__avatars" data-speaking={isSpeaking ? "true" : "false"}>
            {participants.slice(0, 4).map((member) => {
              const charObj = "sprites" in member ? (member as Character) : undefined;
              const spriteIdx = resolveSpriteIndex(member);
              const speakingThis = isSpeaking && (!subtitleSpeaker || subtitleSpeaker === member.name);
              return (
                <div
                  className="im-call-voice-stage__member"
                  data-speaking={speakingThis ? "true" : "false"}
                  key={member.name}
                >
                  <div className="im-call-voice-stage__ring" aria-hidden />
                  <Portrait
                    active={speakingThis}
                    alt={member.name}
                    className="im-call-voice-stage__portrait"
                    crop={resolveSpritePortraitCrop(charObj, spriteIdx)}
                    name={member.name}
                    path={charObj?.sprites?.[spriteIdx]?.path}
                    shape="circle"
                    size={participants.length > 1 ? 68 : 92}
                  />
                  <span className="im-call-voice-stage__name">{member.name}</span>
                </div>
              );
            })}
          </div>
          <p className="im-call-voice-stage__timer">{durationLabel}</p>
        </div>
      )}

      {subtitleText ? (
        <div className="im-call-overlay__subtitle" role="status">
          {subtitleSpeaker ? <strong>{subtitleSpeaker}: </strong> : null}
          <span>{subtitleText}</span>
        </div>
      ) : null}

      <footer className="im-call-overlay__dock" role="toolbar">
        <Button
          aria-pressed={micActive}
          className="im-call-dock-btn"
          icon={
            micActive ? <Mic aria-hidden className="button__icon" /> : <MicOff aria-hidden className="button__icon" />
          }
          onClick={onToggleMic}
          variant={micActive ? "primary" : "default"}
        >
          {t("im.call.toggleMic")}
        </Button>

        {isVideo ? (
          <Button
            aria-pressed={cameraActive && cameraEnabled}
            className="im-call-dock-btn"
            icon={
              cameraActive && cameraEnabled ? (
                <Camera aria-hidden className="button__icon" />
              ) : (
                <CameraOff aria-hidden className="button__icon" />
              )
            }
            onClick={onToggleSelfCamera}
            variant={cameraActive && cameraEnabled ? "primary" : "default"}
          >
            {t("im.call.toggleCamera")}
          </Button>
        ) : null}

        <Button
          className="im-call-dock-btn"
          icon={
            isVideo ? <Phone aria-hidden className="button__icon" /> : <Video aria-hidden className="button__icon" />
          }
          onClick={() => onSwitchMode(isVideo ? "voice" : "video")}
          variant="default"
        >
          {t(isVideo ? "im.call.switchToVoice" : "im.call.switchToVideo")}
        </Button>

        {isSpeaking ? (
          <Button
            className="im-call-dock-btn"
            icon={<SkipForward aria-hidden className="button__icon" />}
            onClick={onSkipSpeech}
            variant="default"
          >
            {t("im.call.skipSpeech")}
          </Button>
        ) : null}

        <Button
          className="im-call-dock-btn im-call-dock-btn--hangup"
          icon={<PhoneOff aria-hidden className="button__icon" />}
          onClick={onHangUp}
          variant="danger"
        >
          {t("im.call.hangup")}
        </Button>
      </footer>
    </section>
  );
}
