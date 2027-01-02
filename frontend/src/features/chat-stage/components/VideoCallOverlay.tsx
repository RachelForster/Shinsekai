import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Maximize2, MessageSquare, Mic, MicOff, PhoneOff, SwitchCamera, Video, VideoOff } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import type { VideoCallFacingMode } from "../hooks/useVideoCallCapture";
import "./VideoCallOverlay.css";

type PipCorner = "top-right" | "top-left" | "bottom-right" | "bottom-left";

export interface VideoCallOverlayProps {
  active: boolean;
  bindPreviewVideo: (el: HTMLVideoElement | null) => void;
  callStartedAt: number | null;
  cameraEnabled: boolean;
  characterName: string;
  chatExpanded: boolean;
  facingMode: VideoCallFacingMode;
  liveSubtitleSpeaker?: string;
  liveSubtitleText?: string;
  micDisabled?: boolean;
  micEnabled: boolean;
  onFlipCamera: () => void;
  onHangUp: () => void;
  onToggleCamera: () => void;
  onToggleChatExpanded: () => void;
  onToggleMic: () => void;
  starting: boolean;
  switchingCamera: boolean;
}

function formatCallDuration(elapsedSeconds: number): string {
  const safe = Math.max(0, Math.floor(elapsedSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function VideoCallOverlay({
  active,
  bindPreviewVideo,
  callStartedAt,
  cameraEnabled,
  characterName,
  chatExpanded,
  facingMode,
  liveSubtitleSpeaker,
  liveSubtitleText,
  micDisabled = false,
  micEnabled,
  onFlipCamera,
  onHangUp,
  onToggleCamera,
  onToggleChatExpanded,
  onToggleMic,
  starting,
  switchingCamera,
}: VideoCallOverlayProps) {
  const { t } = useI18n();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pipCorner, setPipCorner] = useState<PipCorner>("top-right");
  const [pipExpanded, setPipExpanded] = useState(false);
  const [dragOffset, setDragOffset] = useState<{ dx: number; dy: number } | null>(null);

  const dragRef = useRef<{
    moved: boolean;
    pointerId: number;
    startX: number;
    startY: number;
  } | null>(null);

  useEffect(() => {
    if (!active || callStartedAt == null) {
      return;
    }
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active, callStartedAt]);

  useEffect(() => {
    if (!active) {
      setPipExpanded(false);
      setDragOffset(null);
      dragRef.current = null;
    }
  }, [active]);

  if (!active && !starting) {
    return null;
  }

  const durationText =
    active && callStartedAt != null
      ? formatCallDuration((nowMs - callStartedAt) / 1000)
      : t("chat.videoCall.connecting");
  const callerLabel = characterName.trim() || t("chat.videoCall.title");
  const trimmedSubtitle = liveSubtitleText?.trim() || "";

  const handlePipPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      moved: false,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    };
  };

  const handlePipPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;
    if (!state.moved && Math.hypot(dx, dy) >= 6) {
      state.moved = true;
    }
    if (state.moved) {
      setDragOffset({ dx, dy });
    }
  };

  const handlePipPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== event.pointerId) {
      return;
    }
    dragRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    setDragOffset(null);
    if (!state.moved) {
      setPipExpanded((current) => !current);
      return;
    }
    const halfWidth = typeof window !== "undefined" ? window.innerWidth / 2 : 300;
    const halfHeight = typeof window !== "undefined" ? window.innerHeight / 2 : 400;
    const isLeft = event.clientX < halfWidth;
    const isTop = event.clientY < halfHeight;
    setPipCorner(isTop ? (isLeft ? "top-left" : "top-right") : isLeft ? "bottom-left" : "bottom-right");
  };

  return (
    <section
      aria-label={t("chat.videoCall.title")}
      className="video-call-overlay"
      data-chat-expanded={chatExpanded ? "true" : "false"}
      data-video-call-active={active ? "true" : "false"}
    >
      {chatExpanded ? (
        <div className="video-call-compact-bar" data-chat-stage-hitbox="true">
          <div className="video-call-compact-bar__info">
            <span aria-hidden className="video-call-status-dot" data-connecting={starting ? "true" : "false"} />
            <span className="video-call-compact-bar__name">{callerLabel}</span>
            <span className="video-call-compact-bar__timer">{durationText}</span>
          </div>
          <div className="video-call-compact-bar__actions">
            <button
              aria-label={t(micEnabled ? "chat.videoCall.micOn" : "chat.videoCall.micOff")}
              aria-pressed={micEnabled}
              className="video-call-mini-btn"
              data-active={micEnabled ? "true" : "false"}
              disabled={micDisabled}
              onClick={onToggleMic}
              title={t(micEnabled ? "chat.videoCall.micOn" : "chat.videoCall.micOff")}
              type="button"
            >
              {micEnabled ? <Mic aria-hidden size={16} /> : <MicOff aria-hidden size={16} />}
            </button>
            <button
              aria-label={t("chat.videoCall.hideChat")}
              className="video-call-mini-btn"
              onClick={onToggleChatExpanded}
              title={t("chat.videoCall.hideChat")}
              type="button"
            >
              <Maximize2 aria-hidden size={16} />
            </button>
            <button
              aria-label={t("chat.videoCall.hangUp")}
              className="video-call-mini-btn video-call-mini-btn--hangup"
              onClick={onHangUp}
              title={t("chat.videoCall.hangUp")}
              type="button"
            >
              <PhoneOff aria-hidden size={16} />
            </button>
          </div>
        </div>
      ) : (
        <header className="video-call-top-bar" data-chat-stage-hitbox="true">
          <div className="video-call-caller">
            <span aria-hidden className="video-call-status-dot" data-connecting={starting ? "true" : "false"} />
            <div className="video-call-caller__meta">
              <span className="video-call-caller__name">{callerLabel}</span>
              <span className="video-call-caller__timer">{durationText}</span>
            </div>
          </div>
          <div className="video-call-top-actions">
            <button
              aria-label={t("chat.videoCall.showChat")}
              className="video-call-mini-btn"
              onClick={onToggleChatExpanded}
              title={t("chat.videoCall.showChat")}
              type="button"
            >
              <MessageSquare aria-hidden size={16} />
            </button>
          </div>
        </header>
      )}

      <div
        aria-label={t("chat.videoCall.swapView")}
        aria-pressed={pipExpanded}
        className="video-call-pip"
        data-chat-stage-hitbox="true"
        data-corner={pipCorner}
        data-dragging={dragOffset ? "true" : "false"}
        data-expanded={pipExpanded ? "true" : "false"}
        onPointerCancel={handlePipPointerEnd}
        onPointerDown={handlePipPointerDown}
        onPointerMove={handlePipPointerMove}
        onPointerUp={handlePipPointerEnd}
        role="button"
        style={dragOffset ? { transform: `translate3d(${dragOffset.dx}px, ${dragOffset.dy}px, 0)` } : undefined}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            setPipExpanded((current) => !current);
          }
        }}
      >
        <video
          aria-label={t("chat.videoCall.selfPreview")}
          autoPlay
          className="video-call-pip__video"
          data-mirrored={facingMode === "user" ? "true" : "false"}
          hidden={!cameraEnabled}
          muted
          playsInline
          ref={bindPreviewVideo}
        />
        {!cameraEnabled ? (
          <div className="video-call-pip__off">
            <VideoOff aria-hidden size={22} />
            <span>{t("chat.videoCall.cameraOff")}</span>
          </div>
        ) : null}
        <span className="video-call-pip__badge">
          {t(facingMode === "user" ? "chat.videoCall.frontCamera" : "chat.videoCall.backCamera")}
        </span>
      </div>

      {!chatExpanded ? (
        <div className="video-call-bottom-area">
          {trimmedSubtitle ? (
            <div className="video-call-subtitle" role="status">
              {liveSubtitleSpeaker ? (
                <span className="video-call-subtitle__speaker">{liveSubtitleSpeaker}:</span>
              ) : null}
              <span>{trimmedSubtitle}</span>
            </div>
          ) : !cameraEnabled ? (
            <div className="video-call-subtitle" role="status">
              <span>{t("chat.videoCall.cameraOffHint")}</span>
            </div>
          ) : null}

          <div className="video-call-bottom-dock" data-chat-stage-hitbox="true">
            <div className="video-call-action">
              <button
                aria-label={t(micEnabled ? "chat.videoCall.micOn" : "chat.videoCall.micOff")}
                aria-pressed={micEnabled}
                className="video-call-action__btn"
                data-active={micEnabled ? "true" : "false"}
                disabled={micDisabled}
                onClick={onToggleMic}
                type="button"
              >
                {micEnabled ? <Mic aria-hidden size={21} /> : <MicOff aria-hidden size={21} />}
              </button>
              <span className="video-call-action__label">
                {t(micEnabled ? "chat.videoCall.micOn" : "chat.videoCall.micOff")}
              </span>
            </div>

            <div className="video-call-action">
              <button
                aria-label={t("chat.videoCall.flipCamera")}
                className="video-call-action__btn"
                disabled={starting || switchingCamera || !cameraEnabled}
                onClick={onFlipCamera}
                type="button"
              >
                <SwitchCamera aria-hidden size={21} />
              </button>
              <span className="video-call-action__label">{t("chat.videoCall.flipCamera")}</span>
            </div>

            <div className="video-call-action">
              <button
                aria-label={t("chat.videoCall.hangUp")}
                className="video-call-action__btn video-call-action__btn--hangup"
                onClick={onHangUp}
                type="button"
              >
                <PhoneOff aria-hidden size={22} />
              </button>
              <span className="video-call-action__label">{t("chat.videoCall.hangUp")}</span>
            </div>

            <div className="video-call-action">
              <button
                aria-label={t(cameraEnabled ? "chat.videoCall.turnCameraOff" : "chat.videoCall.turnCameraOn")}
                aria-pressed={cameraEnabled}
                className="video-call-action__btn"
                data-active={cameraEnabled ? "true" : "false"}
                disabled={starting || switchingCamera}
                onClick={onToggleCamera}
                type="button"
              >
                {cameraEnabled ? <Video aria-hidden size={21} /> : <VideoOff aria-hidden size={21} />}
              </button>
              <span className="video-call-action__label">
                {t(cameraEnabled ? "chat.videoCall.turnCameraOff" : "chat.videoCall.turnCameraOn")}
              </span>
            </div>

            <div className="video-call-action">
              <button
                aria-label={t("chat.videoCall.showChat")}
                aria-pressed={chatExpanded}
                className="video-call-action__btn"
                onClick={onToggleChatExpanded}
                type="button"
              >
                <MessageSquare aria-hidden size={21} />
              </button>
              <span className="video-call-action__label">{t("chat.videoCall.showChat")}</span>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
