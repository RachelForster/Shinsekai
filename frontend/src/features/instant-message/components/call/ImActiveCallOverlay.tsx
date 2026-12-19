import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Camera,
  CameraOff,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Phone,
  PhoneOff,
  Send,
  SkipForward,
  Video,
} from "lucide-react";

import { Portrait, resolveSpritePortraitCrop } from "../../../../shared/components/Portrait";
import { useI18n } from "../../../../shared/i18n";
import type { Character, ImCallMode, ImCallState, ImThreadSummary } from "../../../../shared/platform/types";
import { Button, IconButton } from "../../../../shared/ui";
import type { ImVideoStageState } from "../../hooks/useImVideoStage";
import { formatCallDuration } from "../../model/callRecord";
import { ImVideoCallStage } from "./ImVideoCallStage";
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
  onSendMessage?: (text: string) => Promise<void>;
  onSkipSpeech: () => void;
  onSwitchMode: (mode: ImCallMode) => void;
  onToggleMic: () => void;
  onToggleSelfCamera: () => void;
  sending?: boolean;
  subtitle: { speaker: string; text: string } | null;
  videoStage: ImVideoStageState;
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
  onSendMessage,
  onSkipSpeech,
  onSwitchMode,
  onToggleMic,
  onToggleSelfCamera,
  sending = false,
  subtitle,
  videoStage,
}: ImActiveCallOverlayProps) {
  const { t } = useI18n();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [quickText, setQuickText] = useState("");
  const quickInputRef = useRef<HTMLInputElement | null>(null);
  const isActive = callState.status === "active";

  const handleQuickSubmit = (event: FormEvent) => {
    event.preventDefault();
    const text = quickText.trim();
    if (!text || sending || !onSendMessage) return;
    setQuickText("");
    void onSendMessage(text).finally(() => {
      window.requestAnimationFrame(() => quickInputRef.current?.focus({ preventScroll: true }));
    });
  };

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
        <ImVideoCallStage
          bindPreviewVideo={bindPreviewVideo}
          cameraActive={cameraActive}
          cameraEnabled={cameraEnabled}
          cameraStarting={cameraStarting}
          isSpeaking={isSpeaking}
          participants={participants}
          subtitleSpeaker={subtitleSpeaker}
          thinking={sending}
          videoStage={videoStage}
        />
      ) : (
        <div className="im-call-voice-stage">
          <div className="im-call-voice-stage__avatars" data-speaking={isSpeaking ? "true" : "false"}>
            {participants.slice(0, 4).map((member) => {
              const charObj = "sprites" in member ? (member as Character) : undefined;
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
                    crop={resolveSpritePortraitCrop(charObj, 0)}
                    name={member.name}
                    path={charObj?.sprites?.[0]?.path}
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

      {onSendMessage ? (
        <form className="im-call-overlay__quick-input" onSubmit={handleQuickSubmit}>
          <input
            aria-label={t("im.composer.placeholder")}
            disabled={sending}
            onChange={(event) => setQuickText(event.target.value)}
            placeholder={t("im.composer.placeholder")}
            ref={quickInputRef}
            type="text"
            value={quickText}
          />
          <Button disabled={sending || !quickText.trim()} type="submit" variant="primary">
            <Send aria-hidden size={14} />
            {t("im.composer.send")}
          </Button>
        </form>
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
