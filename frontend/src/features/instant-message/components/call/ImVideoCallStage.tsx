import { useMemo, useState, type CSSProperties } from "react";

import { fileUrl } from "../../../../entities/files/repository";
import { CharacterVisual, STATIC_AVATAR_TYPE } from "../../../../modules/character-visual";
import { Portrait, resolveSpritePortraitCrop } from "../../../../shared/components/Portrait";
import { useI18n } from "../../../../shared/i18n";
import type { Character, Sprite } from "../../../../shared/platform/types";
import { hideBrokenStageAsset, stageAssetUrl } from "../../../chat-stage/chatStageUtils";
import { BackgroundTransitionLayer } from "../../../chat-stage/components/BackgroundTransitionLayer";
import { SpriteMotionBox } from "../../../chat-stage/components/SpriteMotionBox";
import { AmbientLayer, EffectImageLayer } from "../../../chat-stage/components/StageLayers";
import { chatStageSpriteAxisCenter, chatStageSpriteCharacterName } from "../../../chat-stage/state/sprites";
import type { ChatStageSprite } from "../../../chat-stage/state/types";
import "../../../chat-stage/styles/stage-effects.css";
import type { ImVideoStageState } from "../../hooks/useImVideoStage";

function resolveImStageAssetUrl(path?: string): string {
  if (!path) return "";
  if (/^\/assets\//i.test(path)) {
    const mapped = fileUrl(path);
    if (mapped && mapped !== path) {
      return mapped;
    }
  }
  return stageAssetUrl(path);
}

export interface ImVideoCallStageProps {
  bindPreviewVideo: (node: HTMLVideoElement | null) => void;
  cameraActive: boolean;
  cameraEnabled: boolean;
  cameraStarting: boolean;
  isSpeaking: boolean;
  participants: readonly (Character | { name: string; sprites: Character["sprites"] })[];
  subtitleSpeaker: string;
  thinking?: boolean;
  videoStage: ImVideoStageState;
}

function buildStageSprite(
  member: Character | { name: string; sprites: Character["sprites"] },
  slot: number,
  spriteIdx: number,
  stateSequence: number,
): ChatStageSprite | null {
  const fullChar = "avatar_type" in member ? (member as Character) : undefined;
  const rawType = (fullChar?.avatar_type ?? STATIC_AVATAR_TYPE).trim().toLowerCase() || STATIC_AVATAR_TYPE;
  const modelBank = rawType !== STATIC_AVATAR_TYPE ? fullChar?.avatars?.[rawType] : undefined;
  const useModel = Boolean(modelBank?.model_path);
  const effectiveType = useModel ? rawType : STATIC_AVATAR_TYPE;
  const sprites: readonly Sprite[] = useModel ? (modelBank?.sprites ?? []) : (member.sprites ?? []);
  if (sprites.length === 0 && !useModel) {
    return null;
  }
  const safeIndex = sprites.length > 0 ? Math.min(Math.max(0, spriteIdx), sprites.length - 1) : 0;
  const picked = sprites[safeIndex];
  const path = picked?.path ?? "";
  if (!path && !useModel) {
    return null;
  }
  const transitions = fullChar?.sprite_transitions
    ?.filter((edge) => edge.to_path === path)
    .map((edge) => ({ fromUrl: edge.from_path, url: edge.path }));
  return {
    applyMode: "play",
    avatarType: effectiveType,
    characterName: member.name,
    id: `${member.name}:${safeIndex}`,
    label: member.name,
    modelUrl: useModel ? (modelBank?.model_path ?? "") : "",
    mouthSync: picked?.mouth_sync ?? undefined,
    path,
    portraitCrop: fullChar ? resolveSpritePortraitCrop(fullChar, safeIndex) : undefined,
    scale: fullChar?.sprite_scale || 1,
    slot,
    stateSequence,
    transitions,
  };
}

export function ImVideoCallStage({
  bindPreviewVideo,
  cameraActive,
  cameraEnabled,
  cameraStarting,
  isSpeaking,
  participants,
  subtitleSpeaker,
  thinking = false,
  videoStage,
}: ImVideoCallStageProps) {
  const { t } = useI18n();
  const [failedSpriteKeys, setFailedSpriteKeys] = useState<Record<string, true>>({});

  const visibleParticipants = useMemo(
    () => participants.filter((member) => !videoStage.leftCharacters.has(member.name)),
    [participants, videoStage.leftCharacters],
  );

  const stageSprites = useMemo(() => {
    const out: ChatStageSprite[] = [];
    visibleParticipants.slice(0, 4).forEach((member, idx) => {
      const spriteIdx = videoStage.spriteIndexByCharacter[member.name] ?? 0;
      const stateSeq = videoStage.spriteStateSeqByCharacter[member.name] ?? 1;
      const built = buildStageSprite(member, idx, spriteIdx, stateSeq);
      if (built) out.push(built);
    });
    return out;
  }, [videoStage.spriteIndexByCharacter, videoStage.spriteStateSeqByCharacter, visibleParticipants]);

  const renderableSprites = useMemo(
    () => stageSprites.filter((sprite) => !failedSpriteKeys[`${sprite.id}:${sprite.path}`]),
    [failedSpriteKeys, stageSprites],
  );

  const activeSpeaker = subtitleSpeaker || videoStage.activeSpeaker;
  const trimmedSpeaker = activeSpeaker.trim();
  const hasSpeakingSprite =
    trimmedSpeaker.length > 0 &&
    renderableSprites.some((sprite) => chatStageSpriteCharacterName(sprite) === trimmedSpeaker);

  return (
    <div className="im-call-stage">
      <BackgroundTransitionLayer
        hidden={false}
        path={videoStage.backgroundPath}
        transition={videoStage.backgroundTransition}
        transparent={!videoStage.backgroundPath}
      />
      <AmbientLayer effects={videoStage.ambientEffects} hidden={false} layer="back" />

      {renderableSprites.length > 0 ? (
        <div className="sprite-layer" data-count={renderableSprites.length}>
          {renderableSprites.map((sprite, index) => {
            const spriteName = chatStageSpriteCharacterName(sprite);
            const speaking = hasSpeakingSprite && spriteName === trimmedSpeaker;
            const axisCenter = chatStageSpriteAxisCenter(
              renderableSprites,
              sprite,
              index,
              Math.max(1, renderableSprites.length),
            );
            const spriteMotion =
              videoStage.spriteMotions[spriteName] ??
              videoStage.spriteMotions[sprite.label] ??
              videoStage.spriteMotions[sprite.id];
            const failureKey = `${sprite.id}:${sprite.path}`;
            return (
              <figure
                className="sprite-layer__figure"
                data-axis-center={String(axisCenter)}
                data-dim={hasSpeakingSprite && !speaking ? "true" : "false"}
                data-draggable="false"
                data-slot={sprite.slot ?? index}
                data-speaking={speaking ? "true" : "false"}
                key={spriteName || sprite.id}
                style={
                  {
                    "--sprite-axis-center": `${axisCenter}%`,
                    "--sprite-layer-order": index + 1,
                    "--sprite-offset-x": `${sprite.x ?? 0}px`,
                    "--sprite-offset-y": `${sprite.y ?? 0}px`,
                    "--sprite-scale": sprite.scale ?? 1,
                  } as CSSProperties
                }
              >
                <SpriteMotionBox motion={spriteMotion}>
                  <CharacterVisual
                    active
                    asset={{
                      id: sprite.id,
                      label: sprite.label,
                      url: resolveImStageAssetUrl(sprite.path),
                      avatarType: sprite.avatarType ?? "static",
                      modelUrl: sprite.modelUrl ? resolveImStageAssetUrl(sprite.modelUrl) : "",
                      mouthSync: sprite.mouthSync ? resolveImStageAssetUrl(sprite.mouthSync) : undefined,
                      transitions: sprite.transitions?.map((edge) => ({
                        ...edge,
                        fromUrl: resolveImStageAssetUrl(edge.fromUrl),
                        url: resolveImStageAssetUrl(edge.url),
                      })),
                    }}
                    hitbox={false}
                    trimHorizontal
                    className="sprite-layer__image"
                    onImageError={(event) => {
                      hideBrokenStageAsset(event);
                      setFailedSpriteKeys((prev) => (prev[failureKey] ? prev : { ...prev, [failureKey]: true }));
                    }}
                    onMouseDown={() => {}}
                    mode={sprite.applyMode ?? "play"}
                    voiceCharacterName={spriteName}
                    attention={
                      speaking && isSpeaking
                        ? "responding"
                        : thinking && spriteName === trimmedSpeaker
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
      ) : (
        <div className="im-call-stage__fallback-portraits">
          {visibleParticipants.slice(0, 4).map((member) => {
            const charObj = "avatar_type" in member ? (member as Character) : undefined;
            const speakingThis = isSpeaking && (!activeSpeaker || activeSpeaker === member.name);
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
                  crop={resolveSpritePortraitCrop(charObj, 0)}
                  name={member.name}
                  path={charObj?.sprites?.[0]?.path}
                  shape="circle"
                  size={visibleParticipants.length > 1 ? 84 : 112}
                />
                <span className="im-call-voice-stage__name">{member.name}</span>
              </div>
            );
          })}
        </div>
      )}

      <AmbientLayer effects={videoStage.ambientEffects} hidden={false} layer="front" />
      <EffectImageLayer effect={videoStage.effectImage} />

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
  );
}
