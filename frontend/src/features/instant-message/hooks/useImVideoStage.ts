import { useCallback, useEffect, useRef, useState } from "react";

import { resolveImVoiceUrl } from "../../../entities/im/repository";
import { routeAvatarSpeechEvent, routeAvatarVoice } from "../../../modules/character-visual";
import type { ImStageActionSegmentData } from "../../../shared/platform/types";
import { SoundPlayer } from "../../chat-stage/audio/soundPlayer";
import { stageAssetUrl } from "../../chat-stage/chatStageUtils";
import type {
  ChatStageAmbientEffect,
  ChatStageBackgroundTransition,
  ChatStageEffectImage,
  ChatStageSpriteMotion,
} from "../../chat-stage/state/types";

export interface UseImVideoStageOptions {
  active: boolean;
  activeThreadId?: string;
  defaultBackgroundPath?: string;
}

export function useImVideoStage({ active, activeThreadId, defaultBackgroundPath = "" }: UseImVideoStageOptions) {
  const [backgroundPath, setBackgroundPath] = useState(defaultBackgroundPath);
  const [backgroundTransition, setBackgroundTransition] = useState<ChatStageBackgroundTransition | null>(null);
  const [spriteIndexByCharacter, setSpriteIndexByCharacter] = useState<Record<string, number>>({});
  const [spriteStateSeqByCharacter, setSpriteStateSeqByCharacter] = useState<Record<string, number>>({});
  const [spriteMotions, setSpriteMotions] = useState<Record<string, ChatStageSpriteMotion>>({});
  const [leftCharacters, setLeftCharacters] = useState<ReadonlySet<string>>(() => new Set());
  const [effectImage, setEffectImage] = useState<ChatStageEffectImage | null>(null);
  const [ambientEffects, setAmbientEffects] = useState<ChatStageAmbientEffect[]>([]);
  const [activeSpeaker, setActiveSpeaker] = useState("");
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);

  const playerRef = useRef<SoundPlayer | null>(null);
  const seqRef = useRef(0);
  const nextSeq = () => {
    seqRef.current += 1;
    return seqRef.current;
  };

  const resetStage = useCallback(() => {
    setBackgroundPath(defaultBackgroundPath);
    setBackgroundTransition(null);
    setSpriteIndexByCharacter({});
    setSpriteStateSeqByCharacter({});
    setSpriteMotions({});
    setLeftCharacters(new Set());
    setEffectImage(null);
    setAmbientEffects([]);
    setActiveSpeaker("");
    setPlayingVoiceId(null);
    playerRef.current?.stopAll();
  }, [defaultBackgroundPath]);

  useEffect(() => {
    if (!active) {
      resetStage();
      return;
    }
    setBackgroundPath((prev) => prev || defaultBackgroundPath);
  }, [active, defaultBackgroundPath, resetStage]);

  useEffect(() => {
    resetStage();
  }, [activeThreadId, resetStage]);

  useEffect(() => {
    if (!active || typeof Audio === "undefined") {
      return;
    }
    const player = new SoundPlayer(undefined, routeAvatarVoice, routeAvatarSpeechEvent);
    playerRef.current = player;
    const unsubscribe = player.subscribeVoiceSignal((signal) => {
      if (signal.state === "started") {
        setPlayingVoiceId(signal.playbackId);
      } else {
        setPlayingVoiceId((current) => (current === signal.playbackId ? null : current));
      }
    });
    return () => {
      unsubscribe();
      player.dispose();
      playerRef.current = null;
      setPlayingVoiceId(null);
    };
  }, [active]);

  useEffect(() => {
    playerRef.current?.setAmbientAudio(
      ambientEffects.map((effect) => ({
        key: `ambient:${effect.key}`,
        url: effect.audioUrl ? stageAssetUrl(effect.audioUrl) : "",
      })),
    );
  }, [ambientEffects]);

  const applyStageAction = useCallback((action: ImStageActionSegmentData) => {
    const speaker = (action.speaker ?? "").trim();
    if (speaker) {
      setActiveSpeaker(speaker);
      setLeftCharacters((prev) => {
        if (!prev.has(speaker)) return prev;
        const next = new Set(prev);
        next.delete(speaker);
        return next;
      });
    }

    if (speaker && typeof action.sprite_index === "number" && action.sprite_index >= 0) {
      const nextIdx = action.sprite_index;
      setSpriteIndexByCharacter((prev) => ({ ...prev, [speaker]: nextIdx }));
      setSpriteStateSeqByCharacter((prev) => ({ ...prev, [speaker]: (prev[speaker] ?? 0) + 1 }));
    }

    if (speaker && action.motion) {
      const motion = action.motion.trim().toLowerCase();
      if (motion) {
        const durationMs = Math.max(200, action.motion_duration_ms ?? 500);
        const seq = nextSeq();
        setSpriteMotions((prev) => ({ ...prev, [speaker]: { durationMs, motion, seq } }));
      }
    }

    if (action.background_path) {
      setBackgroundPath(action.background_path);
      if (action.background_transition) {
        const seq = nextSeq();
        setBackgroundTransition({ effect: action.background_transition, seq });
      }
    }

    const leaves = [...(action.leave_speakers ?? [])];
    if (action.effect) {
      const eff = action.effect;
      const player = playerRef.current;
      if (eff.mode === "leave") {
        if (speaker && !leaves.includes(speaker)) leaves.push(speaker);
      } else if (eff.mode === "once") {
        if (eff.audio_url && player) {
          player.playEffect(stageAssetUrl(eff.audio_url));
        }
        if (eff.image_url) {
          const durationMs = Math.max(500, eff.image_duration_ms ?? 8800);
          setEffectImage({
            deadline: performance.now() + durationMs,
            durationMs,
            label: eff.keyword || "",
            seq: nextSeq(),
            url: eff.image_url,
          });
        }
      } else if (eff.mode === "loop" && eff.audio_url && player) {
        player.startLoopEffect(eff.keyword || eff.audio_url, stageAssetUrl(eff.audio_url));
      } else if (eff.mode === "stop" && eff.keyword && player) {
        player.stopLoopEffect(eff.keyword);
      } else if ((eff.mode === "ambient" || eff.mode === "expose" || eff.mode === "shelter") && eff.ambient_url) {
        const key = eff.ambient_key || eff.keyword || eff.ambient_url;
        const entry: ChatStageAmbientEffect = {
          audioUrl: eff.ambient_audio_url,
          key,
          layer: eff.ambient_layer === "front" ? "front" : "back",
          seq: nextSeq(),
          url: eff.ambient_url,
        };
        setAmbientEffects((prev) => [...prev.filter((item) => item.key !== key), entry]);
      } else if (eff.mode === "ambient_stop") {
        const targetKey = (eff.ambient_key || eff.keyword || "").toLowerCase();
        if (targetKey) {
          setAmbientEffects((prev) => prev.filter((item) => item.key.toLowerCase() !== targetKey));
        }
      } else if (eff.mode === "ambient_stop_all") {
        setAmbientEffects([]);
      }
    }

    if (leaves.length > 0) {
      setLeftCharacters((prev) => {
        const next = new Set(prev);
        for (const name of leaves) {
          const clean = name.trim();
          if (clean) next.add(clean);
        }
        return next;
      });
    }
  }, []);

  const playCallVoice = useCallback((voiceId: string, rawUrl: string, speakerName: string) => {
    const resolved = resolveImVoiceUrl(rawUrl) || stageAssetUrl(rawUrl);
    if (!resolved) return;
    if (!playerRef.current) {
      setPlayingVoiceId(voiceId);
      const audio = new Audio(resolved);
      audio.onended = () => setPlayingVoiceId((cur) => (cur === voiceId ? null : cur));
      audio.onerror = () => setPlayingVoiceId((cur) => (cur === voiceId ? null : cur));
      void audio.play().catch(() => setPlayingVoiceId((cur) => (cur === voiceId ? null : cur)));
      return;
    }
    playerRef.current.playVoice(voiceId, resolved, 1, speakerName);
  }, []);

  const stopCallVoice = useCallback(() => {
    playerRef.current?.stopAll();
    setPlayingVoiceId(null);
  }, []);

  return {
    activeSpeaker,
    ambientEffects,
    applyStageAction,
    backgroundPath,
    backgroundTransition,
    effectImage,
    leftCharacters,
    playCallVoice,
    playingVoiceId,
    resetStage,
    spriteIndexByCharacter,
    spriteMotions,
    spriteStateSeqByCharacter,
    stopCallVoice,
  };
}

export type ImVideoStageState = ReturnType<typeof useImVideoStage>;
