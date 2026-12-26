import { useCallback, useEffect, useRef, useState } from "react";

import { markImVoiceRead, resolveImVoiceUrl } from "../../../entities/im/repository";
import type { TranslateFn } from "../../../shared/i18n";
import { getMessageVoiceSegment } from "../../../shared/platform/slices/imSegments";
import type { ImMessage } from "../../../shared/platform/types";
import type { ToastPayload } from "../../../shared/ui";

export interface UseVoiceClipPlayerOptions {
  messages: readonly ImMessage[];
  onVoiceMarkedRead?: (updated: ImMessage) => void;
  showToast: (payload: ToastPayload) => void;
  t: TranslateFn;
  threadId?: string;
}

export function useVoiceClipPlayer({ messages, onVoiceMarkedRead, showToast, t, threadId }: UseVoiceClipPlayerOptions) {
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
  const playbackGenRef = useRef(0);
  const stopCurrentRef = useRef<(() => void) | null>(null);

  const stopVoicePlayback = useCallback(() => {
    playbackGenRef.current += 1;
    stopCurrentRef.current?.();
    stopCurrentRef.current = null;
    setPlayingVoiceId(null);
  }, []);

  useEffect(() => () => stopVoicePlayback(), [stopVoicePlayback]);

  const playUrlInternal = useCallback(
    async (voiceId: string, rawUrl: string) => {
      stopVoicePlayback();
      const generation = playbackGenRef.current;
      const resolvedUrl = resolveImVoiceUrl(rawUrl) || rawUrl;
      if (!resolvedUrl) {
        throw new Error("Voice URL unavailable");
      }
      setPlayingVoiceId(voiceId);
      try {
        await new Promise<void>((resolve, reject) => {
          const audio = new Audio(resolvedUrl);
          let done = false;
          const finish = (err?: unknown) => {
            if (done) return;
            done = true;
            audio.onended = null;
            audio.onerror = null;
            stopCurrentRef.current = null;
            if (err) reject(err);
            else resolve();
          };
          audio.onended = () => finish();
          audio.onerror = () => finish(new Error("Audio playback failed"));
          stopCurrentRef.current = () => {
            audio.pause();
            finish();
          };
          void audio.play().catch(finish);
        });
      } catch {
        if (generation === playbackGenRef.current) {
          showToast({ kind: "error", title: t("chat.history.voiceExpired") });
        }
      } finally {
        if (generation === playbackGenRef.current) {
          setPlayingVoiceId(null);
        }
      }
    },
    [showToast, stopVoicePlayback, t],
  );

  const toggleVoicePlayback = useCallback(
    async (voiceId: string) => {
      if (playingVoiceId === voiceId) {
        stopVoicePlayback();
        return;
      }
      const target = messages.find((item) => getMessageVoiceSegment(item)?.data.file_id === voiceId);
      const voiceSeg = getMessageVoiceSegment(target);
      const rawUrl = voiceSeg?.data.url || "";
      if (!rawUrl) {
        showToast({ kind: "error", title: t("chat.history.voiceExpired") });
        return;
      }
      if (threadId && target && !voiceSeg?.data.read) {
        void markImVoiceRead(threadId, target.id)
          .then((updated) => onVoiceMarkedRead?.(updated))
          .catch(() => undefined);
      }
      await playUrlInternal(voiceId, rawUrl);
    },
    [messages, onVoiceMarkedRead, playUrlInternal, playingVoiceId, showToast, stopVoicePlayback, t, threadId],
  );

  const playDirectVoice = useCallback(
    async (voiceId: string, rawUrl?: string) => {
      if (!rawUrl) return;
      await playUrlInternal(voiceId, rawUrl);
    },
    [playUrlInternal],
  );

  return { playDirectVoice, playingVoiceId, stopVoicePlayback, toggleVoicePlayback };
}
