import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { isVideoMedia } from "../../shared/assets/visualMedia";
import { VisualMedia, type VisualMediaProps } from "../../shared/ui/VisualMedia";
import {
  SPRITE_TRANSITION_FRAME_COUNT,
  SPRITE_TRANSITION_FPS,
  type SpriteTransitionMedia,
  type SpriteTransitionPresentation,
} from "../../shared/assets/spriteTransition";
import { transitionAdjustment } from "./transitionPresentation";
import { useSpriteTransitionPlaybackRate } from "../../shared/assets/useSpriteTransitionPlaybackRate";
import { SpriteMouthMedia } from "./SpriteMouthMedia";
import { FULL_HORIZONTAL_BOUNDS, isHorizontalTrimmed } from "./spriteHorizontalBounds";
import { HorizontalTrimFrame } from "./HorizontalTrimFrame";
import { useHorizontalTrim } from "./useHorizontalTrim";

interface Playback {
  id: number;
  to: string;
  url: string;
  phase: "loading" | "playing" | "waiting" | "fallback";
  duration: number;
  presentation?: SpriteTransitionPresentation;
}

interface Fade {
  id: number;
  to: string;
  phase: "loading" | "out" | "in";
}

const FADE_DURATION_MS = 160;

/** Keep each surface mounted through both handoffs; never discard the preloaded target. */
export function TransitionMedia({
  transitions,
  enabled,
  mouthSync,
  voiceCharacterName,
  trimHorizontal = false,
  ...props
}: VisualMediaProps & {
  transitions?: SpriteTransitionMedia[];
  enabled: boolean;
  mouthSync?: string;
  voiceCharacterName?: string;
  trimHorizontal?: boolean;
}) {
  const mouths = useRef(new Map<string, string>());
  if (mouthSync) mouths.current.set(props.src, mouthSync);
  else mouths.current.delete(props.src);
  const playbackRate = useSpriteTransitionPlaybackRate();
  const [displayed, setDisplayed] = useState(props.src);
  const settled = useRef(props.src);
  const target = useRef(props.src);
  const sequence = useRef(0);
  const [clip, setClip] = useState<Playback | null>(null);
  const playback = useRef(clip);
  playback.current = clip;
  const [fade, setFade] = useState<Fade | null>(null);
  const fading = useRef(fade);
  fading.current = fade;
  const ready = useRef(new Set<string>());
  const failedSource = useRef("");
  const dimensions = useRef(new Map<string, [number, number]>());
  const [aspectRatio, setAspectRatio] = useState(1);
  const host = useRef<HTMLDivElement>(null);
  const bridge = useRef<HTMLVideoElement | null>(null);
  const [viewportAspect, setViewportAspect] = useState(0);
  const [reduced, setReduced] = useState(
    () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
  );
  const incoming = useRef(transitions);
  incoming.current = transitions;
  const onDimensionsRef = useRef(props.onDimensions);
  onDimensionsRef.current = props.onDimensions;

  const { measureSource, pruneRetained, resolveBounds, seedPresentation, syncDimensions } = useHorizontalTrim({
    dimensions,
    enabled: trimHorizontal,
    getActiveSources: () =>
      playback.current ? [settled.current, target.current, playback.current.url] : [settled.current],
    onDimensionsChange: (width, height) => {
      setAspectRatio(width / height);
      onDimensionsRef.current?.(width, height);
    },
  });

  const commit = (src: string) => {
    bridge.current = null;
    settled.current = src;
    playback.current = null;
    fading.current = null;
    setDisplayed(src);
    setClip(null);
    setFade(null);
    syncDimensions();
  };
  const advanceFade = (current: Fade) => {
    if (fading.current?.id !== current.id || fading.current.phase !== current.phase || target.current !== current.to)
      return;
    if (current.phase === "out") {
      // Swap only while fully transparent, retaining the already decoded target.
      commit(current.to);
      const incomingFade: Fade = { ...current, phase: "in" };
      fading.current = incomingFade;
      setFade(incomingFade);
    } else if (current.phase === "in") commit(current.to);
  };
  const isCurrent = (edge: Playback) => playback.current?.id === edge.id && target.current === edge.to;
  const finish = (edge: Playback, failed = false) => {
    if (!isCurrent(edge)) return;
    if (ready.current.has(edge.to)) commit(edge.to);
    else
      setClip((current) =>
        current?.id === edge.id ? { ...current, phase: failed ? "fallback" : "waiting" } : current,
      );
  };
  const rememberDimensions = (src: string, width: number, height: number) => {
    if (width <= 0 || height <= 0) return;
    dimensions.current.set(src, [width, height]);
    // H3 rounds its canvas dimensions. Use enough width for every surface so
    // contain does not shrink the bridge's height between two full-height sprites.
    syncDimensions();
  };

  useEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const change = () => setReduced(Boolean(media?.matches));
    media?.addEventListener("change", change);
    return () => media?.removeEventListener("change", change);
  }, []);

  useLayoutEffect(() => {
    const changed = target.current !== props.src;
    target.current = props.src;
    if (
      !enabled ||
      props.active === false ||
      reduced ||
      document.visibilityState === "hidden" ||
      failedSource.current === settled.current
    ) {
      commit(props.src);
      return;
    }
    if (!changed) return;
    const edge = incoming.current?.find((item) => item.fromUrl === settled.current);
    if (edge && settled.current !== props.src) {
      fading.current = null;
      setFade(null);
      const nextClip: Playback = {
        id: ++sequence.current,
        to: props.src,
        url: edge.url,
        phase: "loading",
        duration: SPRITE_TRANSITION_FRAME_COUNT / SPRITE_TRANSITION_FPS,
        presentation: edge.presentation,
      };
      // Reserve all three canvases before revealing the bridge, even when the
      // target's metadata arrives later than its first transition frame.
      if (edge.presentation) {
        const { from, first, to } = edge.presentation;
        dimensions.current.set(settled.current, [from.width, from.height]);
        dimensions.current.set(edge.url, [first.width, first.height]);
        dimensions.current.set(props.src, [to.width, to.height]);
        seedPresentation(settled.current, edge.url, props.src, edge.presentation);
        playback.current = nextClip;
        syncDimensions();
      }
      setClip(nextClip);
    } else if (settled.current !== props.src || playback.current) {
      // A playing bridge can itself be the outgoing surface on interruption.
      // Keep it mounted and paused until the fade reaches zero opacity.
      if (playback.current?.phase !== "playing" && playback.current?.phase !== "waiting") {
        playback.current = null;
        bridge.current = null;
        setClip(null);
      }
      const next: Fade = {
        id: ++sequence.current,
        to: props.src,
        phase: ready.current.has(props.src) ? "out" : "loading",
      };
      fading.current = next;
      setFade(next);
    } else commit(props.src);
  }, [props.src, props.active, enabled, reduced]);

  useEffect(() => {
    if (!fade) return;
    // transitionend owns normal playback; bound it for browsers that omit the event.
    const timer =
      fade.phase !== "loading" ? window.setTimeout(() => advanceFade(fade), FADE_DURATION_MS + 100) : undefined;
    const hidden = () => {
      if (document.visibilityState === "hidden") commit(target.current);
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [fade]);

  useEffect(() => {
    const element = host.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const resize = () => {
      if (element.clientWidth > 0 && element.clientHeight > 0)
        setViewportAspect(element.clientWidth / element.clientHeight);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const element = bridge.current;
    if (!clip?.presentation || !element || (clip.phase !== "playing" && clip.phase !== "waiting")) return;
    let cancelled = false;
    let callback: number | undefined;
    let animation: number | undefined;
    const update = (mediaTime = element.currentTime) => {
      if (cancelled) return;
      const lastFrameTime = Math.max(clip.duration - 1 / SPRITE_TRANSITION_FPS, 0.001);
      const adjustment = transitionAdjustment(
        clip.presentation,
        mediaTime / lastFrameTime,
        viewportAspect || aspectRatio,
        trimHorizontal
          ? {
              from: resolveBounds(settled.current),
              clip: resolveBounds(clip.url),
              to: resolveBounds(clip.to),
            }
          : undefined,
      );
      element.style.transform = `translate(${adjustment.x * 100}%, ${adjustment.y * 100}%) scale(${adjustment.scale})`;
      element.style.filter = `brightness(${adjustment.brightness})`;
    };
    const frame = (_time: number, metadata?: VideoFrameCallbackMetadata) => {
      update(metadata?.mediaTime);
      if (cancelled || clip.phase !== "playing") return;
      if (element.requestVideoFrameCallback) callback = element.requestVideoFrameCallback(frame);
      else animation = window.requestAnimationFrame(frame);
    };
    frame(0);
    const changed = () => update();
    element.addEventListener("timeupdate", changed);
    return () => {
      cancelled = true;
      element.removeEventListener("timeupdate", changed);
      if (callback !== undefined) element.cancelVideoFrameCallback(callback);
      if (animation !== undefined) window.cancelAnimationFrame(animation);
    };
  }, [clip, viewportAspect, aspectRatio, trimHorizontal, resolveBounds]);

  useEffect(() => {
    const retained = new Set([displayed, props.src, clip?.url].filter((value): value is string => Boolean(value)));
    for (const src of ready.current) if (!retained.has(src)) ready.current.delete(src);
    for (const src of dimensions.current.keys()) if (!retained.has(src)) dimensions.current.delete(src);
    pruneRetained(retained);
  }, [displayed, props.src, clip?.url, pruneRetained]);

  useEffect(() => {
    if (!clip) return;
    const waiting = clip.phase === "waiting" || clip.phase === "fallback";
    const timeout = clip.phase === "playing" ? (clip.duration / playbackRate) * 1000 + 1000 : 2000;
    const timer = window.setTimeout(() => {
      if (!isCurrent(clip)) return;
      if (waiting) commit(clip.to);
      else finish(clip, true);
    }, timeout);
    const hidden = () => {
      if (document.visibilityState === "hidden" && isCurrent(clip)) commit(clip.to);
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [clip, playbackRate]);

  const showClip = clip?.phase === "playing" || clip?.phase === "waiting";
  const displayedTrimmed = trimHorizontal && isHorizontalTrimmed(resolveBounds(displayed));
  const clipBounds = clip && trimHorizontal ? resolveBounds(clip.url) : FULL_HORIZONTAL_BOUNDS;
  const clipNode = clip ? (
    <VisualMedia
      key={trimHorizontal ? undefined : clip.id}
      src={clip.url}
      alt=""
      loop={false}
      preload="auto"
      playbackRate={playbackRate}
      active={props.active !== false && clip.phase !== "fallback" && !fade}
      className={trimHorizontal ? "character-visual__static-image" : "character-visual__transition-layer"}
      style={trimHorizontal ? undefined : { opacity: showClip ? 1 : 0 }}
      onDimensions={(width, height) => rememberDimensions(clip.url, width, height)}
      onFrameReady={(element) => {
        if (trimHorizontal) measureSource(clip.url, element);
        if (!isCurrent(clip) || playback.current?.phase !== "loading") return;
        bridge.current = element instanceof HTMLVideoElement ? element : null;
        const duration = element instanceof HTMLVideoElement ? element.duration : 0;
        setClip((current) =>
          current?.id === clip.id
            ? {
                ...current,
                phase: "playing",
                duration: Number.isFinite(duration) && duration > 0 ? duration : current.duration,
              }
            : current,
        );
      }}
      onEnded={() => finish(clip)}
      onPlayBlocked={() => finish(clip, true)}
      onError={() => finish(clip, true)}
    />
  ) : null;

  return (
    <div
      ref={host}
      className={`${props.className ?? ""} character-visual__transition`}
      style={{ aspectRatio, ...props.style }}
      data-orientation={aspectRatio > 1 ? "landscape" : "portrait"}
      data-trimmed-horizontal={displayedTrimmed ? "true" : undefined}
      data-chat-stage-hitbox={props.hitbox ? "true" : undefined}
      onMouseDown={props.onMouseDown}
    >
      <div
        className="character-visual__transition-content"
        data-fade-phase={fade?.phase}
        style={{
          opacity: fade?.phase === "out" ? 0 : 1,
          transition: fade ? `opacity ${FADE_DURATION_MS}ms ease-in-out` : undefined,
        }}
        onTransitionEnd={(event) => {
          if (event.target === event.currentTarget && event.propertyName === "opacity" && fade) advanceFade(fade);
        }}
      >
        {[...new Set([displayed, props.src])].map((src) => {
          const visible = src === displayed && !showClip;
          const mediaNode = (
            <SpriteMouthMedia
              {...props}
              mouthSync={mouths.current.get(src)}
              voiceCharacterName={voiceCharacterName}
              src={src}
              alt={visible ? props.alt : ""}
              className="character-visual__static-image"
              style={undefined}
              active={props.active !== false && src === displayed && !clip}
              autoPlay={src === displayed && !clip ? props.autoPlay : false}
              preload="auto"
              hitbox={false}
              onMouseDown={undefined}
              onDimensions={(width, height) => {
                rememberDimensions(src, width, height);
              }}
              onLoad={(event) => {
                if (trimHorizontal && event.currentTarget instanceof HTMLImageElement) {
                  measureSource(src, event.currentTarget);
                }
                props.onLoad?.(event);
              }}
              onFrameReady={(element) => {
                if (trimHorizontal) measureSource(src, element);
                ready.current.add(src);
                if (failedSource.current === src) failedSource.current = "";
                props.onFrameReady?.(element);
                const current = playback.current;
                if (current?.to === src && (current.phase === "waiting" || current.phase === "fallback"))
                  finish(current);
                const pending = fading.current;
                if (pending?.to === src && pending.phase === "loading" && target.current === src) {
                  const outgoing: Fade = { ...pending, phase: "out" };
                  fading.current = outgoing;
                  setFade(outgoing);
                }
              }}
              onError={(event) => {
                if (src !== target.current) return;
                failedSource.current = src;
                commit(src);
                props.onError?.(event);
              }}
            />
          );
          return (
            <div
              key={src}
              className="character-visual__transition-layer"
              style={{ opacity: visible ? 1 : 0 }}
              aria-hidden={!visible}
            >
              {trimHorizontal ? (
                <HorizontalTrimFrame
                  bounds={resolveBounds(src)}
                  dimensions={dimensions.current.get(src)}
                  fallbackAspect={aspectRatio}
                  unclipped={isVideoMedia(src)}
                >
                  {mediaNode}
                </HorizontalTrimFrame>
              ) : (
                mediaNode
              )}
            </div>
          );
        })}
        {clip && trimHorizontal ? (
          <div key={clip.id} className="character-visual__transition-layer" style={{ opacity: showClip ? 1 : 0 }}>
            <HorizontalTrimFrame
              bounds={clipBounds}
              dimensions={dimensions.current.get(clip.url)}
              fallbackAspect={aspectRatio}
              unclipped
            >
              {clipNode}
            </HorizontalTrimFrame>
          </div>
        ) : (
          clipNode
        )}
      </div>
    </div>
  );
}
