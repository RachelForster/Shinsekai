import { useEffect, useRef, useState, type MouseEventHandler, type SyntheticEvent } from "react";

import {
  STATIC_AVATAR_TYPE,
  type ApplyMode,
  type AvatarAttention,
  type AvatarSession,
  type CharacterVisualAsset,
} from "./contracts";
import { avatarFormat } from "./registry";
import { avatarAssetUrl, avatarRuntimeAssetUrl } from "./assetUrl";
import { bindAvatarVoice } from "./voiceRoute";
import { normalizeVisualFraming, visualFramingStyle, type VisualFraming } from "./framing";
import "./CharacterVisual.css";
import { type VisualMediaElement } from "../../shared/ui/VisualMedia";
import { TransitionMedia } from "./TransitionMedia";

export interface CharacterVisualProps {
  asset: CharacterVisualAsset;
  className: string;
  onImageError: (event: SyntheticEvent<VisualMediaElement, Event>) => void;
  onMouseDown: MouseEventHandler<HTMLElement>;
  hitbox: boolean;
  mode: ApplyMode;
  active?: boolean;
  voiceCharacterName?: string;
  attention?: AvatarAttention;
  stateSequence?: number;
  restartMotion?: boolean;
  /** Non-destructive, format-independent framing; omitted means the original view. */
  framing?: VisualFraming;
  /** Trim horizontal transparent margins around visible character pixels. */
  trimHorizontal?: boolean;
  /** Temporary preview access, never persisted as character data. */
  onReady?: (session: AvatarSession<unknown, unknown> | null) => void;
}

/** The host owns layout; format modules render inside its model container. */
export function CharacterVisual(props: CharacterVisualProps) {
  const { asset } = props;
  const avatarType = asset.avatarType.trim().toLowerCase() || STATIC_AVATAR_TYPE;
  if (avatarType === STATIC_AVATAR_TYPE) {
    return <StaticVisual {...props} />;
  }
  return <ModelVisual {...props} avatarType={avatarType} key={`${avatarType}:${asset.modelUrl}`} />;
}

function StaticVisual({
  asset,
  className,
  onImageError,
  onMouseDown,
  hitbox,
  framing,
  trimHorizontal,
  active,
  mode,
  voiceCharacterName,
}: CharacterVisualProps) {
  const [aspectRatio, setAspectRatio] = useState(1);
  const style = visualFramingStyle(framing);
  const image = (
    <TransitionMedia
      transitions={asset.transitions}
      mouthSync={asset.mouthSync}
      voiceCharacterName={mode === "edit" ? undefined : voiceCharacterName}
      enabled={mode === "play"}
      trimHorizontal={trimHorizontal}
      alt={asset.label}
      active={active}
      className={style ? "character-visual__static-image" : className}
      hitbox={!style && hitbox}
      onError={onImageError}
      onDimensions={(width, height) => {
        if (width > 0 && height > 0) setAspectRatio(width / height);
      }}
      onMouseDown={style ? undefined : onMouseDown}
      src={asset.url}
    />
  );
  if (!style) return image;
  return (
    <div
      className={`${className} character-visual__static-frame character-visual--framed`}
      style={{ aspectRatio }}
      data-orientation={aspectRatio > 1 ? "landscape" : "portrait"}
      data-chat-stage-hitbox={hitbox ? "true" : undefined}
      onMouseDown={onMouseDown}
    >
      <div className="character-visual__framing-surface" style={style}>
        {image}
      </div>
    </div>
  );
}

function ModelVisual({
  asset,
  avatarType,
  className,
  onMouseDown,
  hitbox,
  mode,
  voiceCharacterName,
  attention = "idle",
  stateSequence,
  restartMotion,
  framing,
  onReady,
}: CharacterVisualProps & { avatarType: string }) {
  const framingStyle = visualFramingStyle(framing);
  const renderScale = 1 / normalizeVisualFraming(framing).heightRatio;
  const renderScaleRef = useRef(renderScale);
  renderScaleRef.current = renderScale;
  const format = avatarFormat(avatarType);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [session, setSession] = useState<AvatarSession<unknown, unknown> | null>(null);
  const [error, setError] = useState("");
  const stateRequests = useRef({ epoch: 0, tail: Promise.resolve(), controllers: new Set<AbortController>() });

  useEffect(() => {
    const requests = stateRequests.current;
    return () => {
      requests.epoch++;
      requests.tail = Promise.resolve();
      requests.controllers.forEach((controller) => controller.abort());
      requests.controllers.clear();
    };
  }, [session]);

  useEffect(() => {
    if (session && voiceCharacterName && mode !== "edit") return bindAvatarVoice(voiceCharacterName, session);
  }, [session, voiceCharacterName, mode]);

  useEffect(() => {
    session?.setAttention?.(mode === "edit" ? "idle" : attention);
  }, [session, attention, mode]);

  useEffect(() => () => session?.setAttention?.("idle"), [session]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (!format) {
      setError(`unknown avatar format: ${avatarType}`);
      return;
    }
    const controller = new AbortController();
    let created: AvatarSession<unknown, unknown> | null = null;
    let observer: ResizeObserver | null = null;
    setError("");
    setSession(null);
    const create = async () => {
      const module = await format.load();
      if (controller.signal.aborted) return;
      const instance = await module.create(
        {
          element: container,
          modelUrl: asset.modelUrl,
          assetUrl: (path) => avatarAssetUrl(asset.modelUrl, path),
          runtimeAssetUrl: (path) => avatarRuntimeAssetUrl(asset.modelUrl, avatarType, path),
          reportError: (err) => {
            if (!controller.signal.aborted) setError(err.message);
          },
        },
        controller.signal,
      );
      if (controller.signal.aborted) {
        instance.dispose();
        return;
      }
      created = instance;
      const resize = () =>
        instance.resize(
          container.clientWidth * renderScaleRef.current,
          container.clientHeight * renderScaleRef.current,
        );
      resize();
      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(resize);
        observer.observe(container);
      }
      setSession(instance);
    };
    void create().catch((err) => {
      if (!controller.signal.aborted) {
        observer?.disconnect();
        created?.dispose();
        created = null;
        setError(err instanceof Error ? err.message : String(err));
      }
    });
    return () => {
      controller.abort();
      observer?.disconnect();
      created?.dispose();
    };
  }, [format, avatarType, asset.modelUrl]);

  useEffect(() => {
    const container = containerRef.current;
    if (!session || !container) return;
    // CSS framing magnifies the canvas; render enough pixels for that magnification.
    session.resize(container.clientWidth * renderScale, container.clientHeight * renderScale);
  }, [session, renderScale]);

  useEffect(() => {
    if (!session) return;
    if (mode === "restore") session.stopMotion?.();
    if (!asset.url) {
      onReady?.(session);
      return () => onReady?.(null);
    }
    const controller = new AbortController();
    const requests = stateRequests.current;
    const queued = session.motionPlayback === "queued" && mode === "play" && !restartMotion;
    if (!queued) {
      requests.epoch++;
      requests.tail = Promise.resolve();
      requests.controllers.forEach((pending) => pending.abort());
      requests.controllers.clear();
    }
    const epoch = requests.epoch;
    if (queued) requests.controllers.add(controller);
    setError("");
    const apply = async () => {
      if (requests.epoch !== epoch || controller.signal.aborted) return;
      if (queued) setError("");
      const response = await fetch(asset.url, { signal: controller.signal });
      if (!response.ok) throw new Error(`Avatar state request failed: ${response.status}`);
      const state: unknown = await response.json();
      // Some transports cannot abort an already buffered response.
      if (controller.signal.aborted || requests.epoch !== epoch) return;
      if (restartMotion) await session.apply(state, mode, controller.signal, { restartMotion: true });
      else await session.apply(state, mode, controller.signal);
      if (!controller.signal.aborted && requests.epoch === epoch) onReady?.(session);
    };
    const result = queued ? requests.tail.then(apply) : apply();
    if (queued) requests.tail = result.catch(() => {});
    void result
      .catch((err) => {
        if (!controller.signal.aborted && requests.epoch === epoch)
          setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => requests.controllers.delete(controller));
    return () => {
      if (!queued) controller.abort();
      onReady?.(null);
    };
  }, [session, asset.url, mode, stateSequence, restartMotion, onReady]);

  return (
    <div
      className={`${className} character-visual__model${framingStyle ? " character-visual--framed" : ""}`}
      data-avatar-type={avatarType}
      data-chat-stage-hitbox={hitbox ? "true" : undefined}
      onMouseDown={onMouseDown}
      aria-label={asset.label}
    >
      <div className="character-visual__framing-surface" style={framingStyle}>
        <div ref={containerRef} className="character-visual__viewport" data-testid="model-container" />
      </div>
      {error ? (
        <div className="character-visual__error" role="status">
          {error}
        </div>
      ) : null}
    </div>
  );
}
