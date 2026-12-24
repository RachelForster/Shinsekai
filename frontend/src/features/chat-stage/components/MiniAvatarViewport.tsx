import { useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { UserRound } from "lucide-react";

import {
  CharacterVisual,
  STATIC_AVATAR_TYPE,
  TransitionMedia,
  type VisualFraming,
} from "../../../modules/character-visual";
import { Portrait } from "../../../shared/components/Portrait";
import { useI18n } from "../../../shared/i18n";
import type { PlayerPortrait } from "../../../shared/platform/types";
import { hideBrokenStageAsset, stageAssetUrl } from "../chatStageUtils";
import { chatStageSpriteCharacterName } from "../state/sprites";
import type { ChatStageSprite } from "../state/types";

interface MiniAvatarViewportProps {
  activeFraming: VisualFraming;
  activePlayerPortrait: PlayerPortrait | null;
  activeSprite?: ChatStageSprite;
  activeVoiceCharacterName: string;
  isSpeaking: boolean;
  isThinking: boolean;
  onClick: () => void;
  onDoubleClick: (event: MouseEvent<HTMLButtonElement>) => void;
  onPointerCancel: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  speakerLabel: string;
}

export function MiniAvatarViewport({
  activeFraming,
  activePlayerPortrait,
  activeSprite,
  activeVoiceCharacterName,
  isSpeaking,
  isThinking,
  onClick,
  onDoubleClick,
  onPointerCancel,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  speakerLabel,
}: MiniAvatarViewportProps) {
  const { t } = useI18n();
  const [failedSpriteAssetKey, setFailedSpriteAssetKey] = useState("");

  const activeAvatarType = (activeSprite?.avatarType ?? STATIC_AVATAR_TYPE).trim().toLowerCase() || STATIC_AVATAR_TYPE;
  const activeSpriteAssetKey = activeSprite
    ? `${activeAvatarType}:${activeSprite.path ?? ""}:${activeSprite.modelUrl ?? ""}`
    : "";
  const canRenderVisualAsset = Boolean(
    activeSprite &&
    (activeAvatarType === STATIC_AVATAR_TYPE ? activeSprite.path : activeSprite.modelUrl) &&
    activeSpriteAssetKey !== failedSpriteAssetKey,
  );
  const activeCharacterKey = activeSprite ? chatStageSpriteCharacterName(activeSprite) || activeSprite.id : "";
  const speakerInitial = Array.from(speakerLabel)[0] ?? "";

  const fallbackNode = (
    <span aria-hidden className="mini-avatar__fallback">
      {speakerInitial ? (
        <span className="mini-avatar__initial">{speakerInitial}</span>
      ) : (
        <UserRound className="mini-avatar__fallback-icon" />
      )}
    </span>
  );

  return (
    <button
      aria-label={speakerLabel ? `${speakerLabel} · ${t("chat.mini.avatarHint")}` : t("chat.mini.avatarHint")}
      className="mini-avatar__core"
      data-chat-stage-hitbox="true"
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onPointerCancel={onPointerCancel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      title={t("chat.mini.avatarHint")}
      type="button"
    >
      {activePlayerPortrait ? (
        <Portrait
          active
          alt={activePlayerPortrait.characterName}
          className="mini-avatar__portrait"
          crop={activePlayerPortrait.crop}
          fallback={fallbackNode}
          key={`player:${activePlayerPortrait.characterName}`}
          name={activePlayerPortrait.characterName}
          onError={hideBrokenStageAsset}
          path={activePlayerPortrait.url}
          shape="circle"
        />
      ) : canRenderVisualAsset && activeSprite ? (
        activeAvatarType === STATIC_AVATAR_TYPE ? (
          <Portrait
            active
            alt={activeSprite.label}
            className="mini-avatar__portrait"
            crop={activeSprite.portraitCrop}
            fallback={fallbackNode}
            key={activeCharacterKey}
            name={speakerLabel || activeSprite.label}
            onError={(event) => {
              hideBrokenStageAsset(event);
              setFailedSpriteAssetKey(activeSpriteAssetKey);
            }}
            path={activeSprite.path}
            renderMedia={(mediaProps) => (
              <TransitionMedia
                {...mediaProps}
                enabled={(activeSprite.applyMode ?? "play") === "play"}
                mouthSync={activeSprite.mouthSync ? stageAssetUrl(activeSprite.mouthSync) : undefined}
                transitions={activeSprite.transitions?.map((edge) => ({
                  ...edge,
                  fromUrl: stageAssetUrl(edge.fromUrl),
                  url: stageAssetUrl(edge.url),
                }))}
                voiceCharacterName={activeVoiceCharacterName}
              />
            )}
            shape="circle"
          />
        ) : (
          <div className="mini-avatar__visual">
            <CharacterVisual
              active
              asset={{
                avatarType: activeSprite.avatarType ?? STATIC_AVATAR_TYPE,
                id: activeSprite.id,
                label: activeSprite.label,
                modelUrl: activeSprite.modelUrl ? stageAssetUrl(activeSprite.modelUrl) : "",
                mouthSync: activeSprite.mouthSync ? stageAssetUrl(activeSprite.mouthSync) : undefined,
                transitions: activeSprite.transitions?.map((edge) => ({
                  ...edge,
                  fromUrl: stageAssetUrl(edge.fromUrl),
                  url: stageAssetUrl(edge.url),
                })),
                url: activeSprite.path ? stageAssetUrl(activeSprite.path) : "",
              }}
              attention={isSpeaking ? "responding" : isThinking ? "thinking" : "idle"}
              className="mini-avatar__visual-surface"
              framing={activeFraming}
              hitbox={false}
              key={activeCharacterKey}
              mode={activeSprite.applyMode ?? "play"}
              onImageError={(event) => {
                hideBrokenStageAsset(event);
                setFailedSpriteAssetKey(activeSpriteAssetKey);
              }}
              onMouseDown={() => {}}
              stateSequence={activeSprite.stateSequence}
              voiceCharacterName={activeVoiceCharacterName}
            />
          </div>
        )
      ) : (
        fallbackNode
      )}
    </button>
  );
}
