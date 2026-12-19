import { useEffect, useState, type CSSProperties, type MouseEventHandler } from "react";
import { Download, X } from "lucide-react";

import { CharacterVisual, type VisualFraming } from "../../../modules/character-visual";
import { useI18n } from "../../../shared/i18n";
import { Button, ThemeFrame, VisualMedia } from "../../../shared/ui";
import type { ChatStageSprite } from "../chatState";
import { hideBrokenStageAsset, layerClassName, stageAssetUrl } from "../chatStageUtils";
import {
  CHAT_STAGE_SPRITE_SLOT_COUNT,
  chatStageSpriteAxisCenter,
  chatStageSpriteCharacterName,
} from "../state/sprites";
import type { ChatStageBackgroundTransition, ChatStageEffectImage, ChatStageSpriteMotion } from "../state/types";
import { BackgroundTransitionLayer } from "./BackgroundTransitionLayer";
import { SpriteMotionBox } from "./SpriteMotionBox";

export { AmbientLayer } from "./AmbientLayer";
export { DialogLayer } from "./StageDialogLayer";
export {
  BusyLayer,
  NotificationLayer,
  OptionsLayer,
  StandaloneDesktopResizeHandles,
  StatLayer,
  TokenUsageLayer,
  ToolConfirmationLayer,
} from "./StageHudLayers";

export function BackgroundLayer({
  hidden,
  onDragStart,
  path,
  transition,
  transparent,
}: {
  hidden: boolean;
  onDragStart?: MouseEventHandler<HTMLElement>;
  path?: string;
  transition?: ChatStageBackgroundTransition | null;
  transparent: boolean;
}) {
  return (
    <BackgroundTransitionLayer
      hidden={hidden}
      onDragStart={onDragStart}
      path={path}
      transition={transition}
      transparent={transparent}
    />
  );
}

export function CgLayer({
  hidden,
  onExit,
  onSave,
  path,
  renderMode = "both",
  saving = false,
  standaloneDesktopWindow = false,
}: {
  hidden: boolean;
  onExit?: () => void;
  onSave?: () => void;
  path?: string;
  renderMode?: "both" | "controls" | "media";
  saving?: boolean;
  standaloneDesktopWindow?: boolean;
}) {
  const { t } = useI18n();
  const src = stageAssetUrl(path);
  return (
    <>
      {renderMode !== "controls" ? (
        <div aria-hidden={hidden} className={layerClassName("chat-stage__cg", hidden)} hidden={hidden}>
          {src ? <VisualMedia active={!hidden} alt="" onError={hideBrokenStageAsset} src={src} /> : null}
        </div>
      ) : null}
      {renderMode !== "media" && !hidden && (onSave || onExit) ? (
        <div
          aria-label={t("chat.cg.controlsLabel")}
          className="chat-stage__cg-controls"
          data-chat-stage-hitbox="true"
          data-standalone-desktop={standaloneDesktopWindow ? "true" : "false"}
          onClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
          role="toolbar"
        >
          <ThemeFrame prefix="chat-toolbar" />
          {onSave ? (
            <Button
              aria-label={t("chat.cg.saveLabel")}
              className="chat-stage__cg-button"
              disabled={!src}
              icon={<Download aria-hidden className="button__icon" />}
              loading={saving}
              onClick={onSave}
              tooltip={t("chat.cg.saveLabel")}
              variant="ghost"
            >
              {t(saving ? "chat.cg.saving" : "chat.cg.save")}
            </Button>
          ) : null}
          {onExit ? (
            <Button
              aria-label={t("chat.cg.exitLabel")}
              className="chat-stage__cg-button"
              icon={<X aria-hidden className="button__icon" />}
              onClick={onExit}
              tooltip={t("chat.cg.exitLabel")}
              variant="ghost"
            >
              {t("chat.cg.exit")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

export function EffectImageLayer({ effect }: { effect?: ChatStageEffectImage | null }) {
  const [timing, setTiming] = useState<{ seq: number; elapsed: number } | null>(null);
  useEffect(() => {
    const remaining = (effect?.deadline ?? 0) - performance.now();
    if (!effect?.url || remaining <= 0) {
      setTiming(null);
      return;
    }
    setTiming({ seq: effect.seq, elapsed: Math.max(0, effect.durationMs - remaining) });
    const timer = window.setTimeout(() => setTiming(null), remaining);
    return () => window.clearTimeout(timer);
  }, [effect?.deadline, effect?.durationMs, effect?.seq, effect?.url]);

  if (!effect?.url || !timing || timing.seq !== effect.seq) return null;
  return (
    <aside
      className="effect-image-layer"
      key={effect.seq}
      role="status"
      style={{ animationDuration: `${effect.durationMs}ms`, animationDelay: `-${timing.elapsed}ms` }}
    >
      <img alt={effect.label} onError={hideBrokenStageAsset} src={stageAssetUrl(effect.url)} />
    </aside>
  );
}

export function SpriteLayer({
  hidden,
  onDragStart,
  runtimeScaleForSprite,
  runtimeFramingForSprite,
  slotCount = CHAT_STAGE_SPRITE_SLOT_COUNT,
  speaker,
  responding = false,
  spriteMotions,
  thinkingCharacterName,
  sprites,
}: {
  hidden: boolean;
  onDragStart?: MouseEventHandler<HTMLElement>;
  runtimeScaleForSprite: (sprite: ChatStageSprite, index: number) => number;
  runtimeFramingForSprite?: (sprite: ChatStageSprite, index: number) => VisualFraming;
  slotCount?: number;
  speaker?: string;
  responding?: boolean;
  spriteMotions?: Record<string, ChatStageSpriteMotion>;
  thinkingCharacterName?: string;
  sprites: ChatStageSprite[];
}) {
  const activeSpeaker = speaker?.trim() ?? "";
  const hasSpeakingSprite =
    activeSpeaker.length > 0 && sprites.some((sprite) => chatStageSpriteCharacterName(sprite) === activeSpeaker);
  return (
    <div
      aria-hidden={hidden}
      className={layerClassName("sprite-layer", hidden)}
      data-count={sprites.length}
      hidden={hidden}
    >
      {sprites.map((sprite, index) => {
        const spriteName = chatStageSpriteCharacterName(sprite);
        const speaking = hasSpeakingSprite && spriteName === activeSpeaker;
        const axisCenter = chatStageSpriteAxisCenter(sprites, sprite, index, slotCount);
        const spriteMotion = spriteMotions?.[spriteName] ?? spriteMotions?.[sprite.label] ?? spriteMotions?.[sprite.id];
        return (
          <figure
            className="sprite-layer__figure"
            data-axis-center={String(axisCenter)}
            data-dim={hasSpeakingSprite && !speaking ? "true" : "false"}
            data-draggable={onDragStart ? "true" : "false"}
            data-slot={sprite.slot ?? index}
            data-speaking={speaking ? "true" : "false"}
            key={spriteName || sprite.id}
            style={
              {
                "--sprite-axis-center": `${axisCenter}%`,
                "--sprite-layer-order": index + 1,
                "--sprite-offset-x": `${sprite.x ?? 0}px`,
                "--sprite-offset-y": `${sprite.y ?? 0}px`,
                "--sprite-scale": (sprite.scale ?? 1) * runtimeScaleForSprite(sprite, index),
              } as CSSProperties
            }
          >
            <SpriteMotionBox motion={spriteMotion}>
              <CharacterVisual
                active={!hidden}
                asset={{
                  id: sprite.id,
                  label: sprite.label,
                  url: stageAssetUrl(sprite.path),
                  avatarType: sprite.avatarType ?? "static",
                  modelUrl: sprite.modelUrl ? stageAssetUrl(sprite.modelUrl) : "",
                  mouthSync: sprite.mouthSync ? stageAssetUrl(sprite.mouthSync) : undefined,
                  transitions: sprite.transitions?.map((edge) => ({
                    ...edge,
                    fromUrl: stageAssetUrl(edge.fromUrl),
                    url: stageAssetUrl(edge.url),
                  })),
                }}
                hitbox={Boolean(onDragStart)}
                framing={runtimeFramingForSprite?.(sprite, index)}
                trimHorizontal
                className="sprite-layer__image"
                onImageError={hideBrokenStageAsset}
                onMouseDown={onDragStart ?? (() => {})}
                mode={sprite.applyMode ?? "play"}
                voiceCharacterName={spriteName}
                attention={
                  hidden
                    ? "idle"
                    : speaking && responding
                      ? "responding"
                      : spriteName === thinkingCharacterName
                        ? "thinking"
                        : "idle"
                }
                stateSequence={sprite.stateSequence}
              />
            </SpriteMotionBox>
          </figure>
        );
      })}
    </div>
  );
}
