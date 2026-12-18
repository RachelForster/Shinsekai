import { useEffect, useRef, useState } from "react";

import { useI18n } from "../../../shared/i18n";
import type { SoundPlayer } from "./soundPlayer";

/**
 * How far the playing voice has got, as a thin bar with a VOICE tab. It is hidden unless the theme asks
 * for it (tokens.status.voiceMeter); the bar is moved by a CSS variable, so playback does not re-render.
 * It only mirrors the voice the user is already hearing and holds no text, so it stays out of the
 * accessibility tree instead of posing as a second status region next to the stage's notification.
 */
export function VoiceMeter({ player }: { player: SoundPlayer | null }) {
  const { t } = useI18n();
  const fillRef = useRef<HTMLSpanElement | null>(null);
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (!player) return;
    return player.subscribeVoiceSignal((signal) => setActive(signal.state === "started"));
  }, [player]);

  useEffect(() => {
    if (!active || !player) return;
    let frame = 0;
    const tick = () => {
      const progress = player.voiceProgress();
      const ratio = progress && progress.duration > 0 ? Math.min(1, progress.currentTime / progress.duration) : 0;
      fillRef.current?.style.setProperty("--voice-meter-progress", ratio.toFixed(4));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active, player]);

  return (
    <div aria-hidden className="chat-stage__voice-meter" data-active={active}>
      <span className="chat-stage__voice-meter-tab">{t("chat.audio.voiceMeter")}</span>
      <span className="chat-stage__voice-meter-track">
        <span className="chat-stage__voice-meter-fill" ref={fillRef} />
      </span>
    </div>
  );
}
