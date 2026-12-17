import {
  CharacterVisual,
  STATIC_AVATAR_TYPE,
  TransitionMedia,
  type AvatarAttention,
} from "../../../modules/character-visual";
import { Portrait } from "../../../shared/components/Portrait";
import type { PlayerPortrait } from "../../../shared/platform/types";
import { hideBrokenStageAsset, stageAssetUrl } from "../chatStageUtils";
import type { SpeakerPortrait } from "../state/speakerPortrait";

export type DialogSpeakerPortraitValue = SpeakerPortrait | PlayerPortrait;

function isModelSpeakerPortrait(
  portrait: DialogSpeakerPortraitValue,
): portrait is Extract<SpeakerPortrait, { kind: "model" }> {
  return "kind" in portrait && portrait.kind === "model";
}

export function isRenderableSpeakerPortrait(
  portrait: DialogSpeakerPortraitValue | null | undefined,
): portrait is DialogSpeakerPortraitValue {
  if (!portrait) {
    return false;
  }
  return isModelSpeakerPortrait(portrait) ? Boolean(portrait.modelUrl) : Boolean(portrait.url);
}

/**
 * Renders the speaker's bust portrait at the lower-left of the dialog using the same unified
 * visual pipeline as MiniAvatarViewport: `<Portrait>` + `<TransitionMedia>` (lip-sync / expression
 * transitions) for static sprites, and `<CharacterVisual>` for Live2D / VRM / MMD models.
 */
export function DialogSpeakerPortrait({
  active,
  attention = "idle",
  portrait,
}: {
  active: boolean;
  attention?: AvatarAttention;
  portrait: DialogSpeakerPortraitValue;
}) {
  if (isModelSpeakerPortrait(portrait)) {
    const resolvedModelUrl = stageAssetUrl(portrait.modelUrl);
    const resolvedUrl = portrait.url ? stageAssetUrl(portrait.url) : "";
    return (
      <div aria-hidden className="dialog-layer__speaker-portrait" key={`model:${portrait.characterName}`}>
        <div className="dialog-layer__speaker-visual">
          <CharacterVisual
            active={active}
            asset={{
              avatarType: portrait.avatarType || STATIC_AVATAR_TYPE,
              id: portrait.id,
              label: portrait.label,
              modelUrl: resolvedModelUrl,
              mouthSync: portrait.mouthSync ? stageAssetUrl(portrait.mouthSync) : undefined,
              transitions: portrait.transitions?.map((edge) => ({
                ...edge,
                fromUrl: stageAssetUrl(edge.fromUrl),
                url: stageAssetUrl(edge.url),
              })),
              url: resolvedUrl,
            }}
            attention={attention}
            className="dialog-layer__speaker-visual-surface"
            framing={portrait.framing}
            hitbox={false}
            mode={portrait.applyMode ?? "play"}
            onImageError={hideBrokenStageAsset}
            onMouseDown={() => {}}
            stateSequence={portrait.stateSequence}
            voiceCharacterName={portrait.voiceCharacterName ?? portrait.characterName}
          />
        </div>
      </div>
    );
  }

  const transitions = "transitions" in portrait ? portrait.transitions : undefined;
  const mouthSync = "mouthSync" in portrait ? portrait.mouthSync : undefined;
  const applyMode = "applyMode" in portrait ? portrait.applyMode : undefined;
  const voiceCharacterName =
    ("voiceCharacterName" in portrait ? portrait.voiceCharacterName : undefined) ?? portrait.characterName;
  const useTransitionMedia = Boolean(mouthSync || transitions?.length);

  return (
    <div aria-hidden className="dialog-layer__speaker-portrait" key={portrait.characterName}>
      <Portrait
        active={active}
        alt=""
        crop={portrait.crop}
        name={portrait.characterName}
        path={portrait.url}
        renderMedia={
          useTransitionMedia
            ? (mediaProps) => (
                <TransitionMedia
                  {...mediaProps}
                  enabled={(applyMode ?? "play") === "play"}
                  mouthSync={mouthSync ? stageAssetUrl(mouthSync) : undefined}
                  transitions={transitions?.map((edge) => ({
                    ...edge,
                    fromUrl: stageAssetUrl(edge.fromUrl),
                    url: stageAssetUrl(edge.url),
                  }))}
                  voiceCharacterName={voiceCharacterName}
                />
              )
            : undefined
        }
        shape="fill"
      />
    </div>
  );
}
