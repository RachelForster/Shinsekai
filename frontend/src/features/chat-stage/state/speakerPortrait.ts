import { characterAvatarType, getCharacterAssets } from "../../../entities/character/assets";
import type { Character } from "../../../entities/config/types";
import { fileUrl, modelFileUrl } from "../../../entities/files/repository";
import { STATIC_AVATAR_TYPE, type VisualFraming } from "../../../modules/character-visual";
import {
  defaultPortraitCrop,
  normalizePortraitCrop,
  resolveSpritePortraitCrop,
} from "../../../shared/components/Portrait";
import { DIALOG_SPEAKER_NARRATION_ALIASES } from "../../../shared/constants";
import type { PlayerPortrait, PortraitCrop, SpriteTransitionMedia } from "../../../shared/platform/types";
import { composeMiniAvatarFraming, MINI_AVATAR_MODEL_FRAMING } from "../components/miniAvatarDisplay";
import { chatStageSpriteCharacterName } from "./sprites";
import type { ChatStageSprite } from "./types";

export interface StaticSpeakerPortrait extends PlayerPortrait {
  kind: "static";
  applyMode?: "play" | "restore";
  mouthSync?: string;
  transitions?: SpriteTransitionMedia[];
  voiceCharacterName?: string;
}

export interface ModelSpeakerPortrait {
  kind: "model";
  applyMode?: "play" | "restore";
  avatarType: string;
  characterName: string;
  framing?: VisualFraming;
  id: string;
  label: string;
  modelUrl: string;
  mouthSync?: string;
  stateSequence?: number;
  transitions?: SpriteTransitionMedia[];
  url: string;
  voiceCharacterName?: string;
}

export type SpeakerPortrait = StaticSpeakerPortrait | ModelSpeakerPortrait;

export interface SpeakerPortraitOptions {
  /** Fallback character catalog for off-stage speakers (or missing portraitCrop metadata). */
  characters?: readonly Character[];
  /** Custom file URL resolver (defaults to platform `fileUrl`). */
  resolveFileUrl?: (path: string) => string;
  /** Custom model asset URL resolver (defaults to platform `modelFileUrl`). */
  resolveModelUrl?: (modelPath: string, path?: string) => string;
  /** Live framing override for an on-stage sprite, matching MiniAvatarViewport. */
  runtimeFramingForSprite?: (sprite: ChatStageSprite, index: number) => VisualFraming;
}

const compactName = (value: string) => value.replace(/\s+/gu, "");

function isNarrationSpeaker(compactSpeaker: string): boolean {
  return (DIALOG_SPEAKER_NARRATION_ALIASES as readonly string[]).includes(compactSpeaker.toUpperCase());
}

function findMatchingCharacter(
  characters: readonly Character[] | undefined,
  compactSpeaker: string,
): Character | undefined {
  if (!characters?.length) {
    return undefined;
  }
  return characters.find((character) => {
    if (compactName(character.name) === compactSpeaker) {
      return true;
    }
    const displayName = character.display_name?.trim();
    return Boolean(displayName && compactName(displayName) === compactSpeaker);
  });
}

function selectCharacterStaticSpriteIndex(character: Character): number {
  const sprites = character.sprites ?? [];
  const preferredIndex = character.portrait_sprite_index;
  if (
    typeof preferredIndex === "number" &&
    Number.isInteger(preferredIndex) &&
    preferredIndex >= 0 &&
    preferredIndex < sprites.length &&
    sprites[preferredIndex]?.path
  ) {
    return preferredIndex;
  }
  const preferredGroup = character.default_sprite_group?.trim();
  if (preferredGroup) {
    const groupIndex = sprites.findIndex((item) => item.path && item.group?.trim() === preferredGroup);
    if (groupIndex >= 0) {
      return groupIndex;
    }
  }
  return sprites.findIndex((item) => Boolean(item.path));
}

function resolveCharacterStaticPortrait(
  character: Character,
  resolveFileUrl: (path: string) => string,
): StaticSpeakerPortrait | null {
  const spriteIndex = selectCharacterStaticSpriteIndex(character);
  if (spriteIndex < 0) {
    return null;
  }
  const sprite = character.sprites[spriteIndex];
  if (!sprite?.path) {
    return null;
  }
  return {
    kind: "static",
    characterName: character.display_name?.trim() || character.name,
    url: resolveFileUrl(sprite.path),
    crop: resolveSpritePortraitCrop(character, spriteIndex),
    mouthSync: sprite.mouth_sync ? resolveFileUrl(sprite.mouth_sync) : undefined,
    voiceCharacterName: character.name,
  };
}

function resolveCharacterFallbackPortrait(
  character: Character,
  resolveFileUrl: (path: string) => string,
  resolveModelUrl: (modelPath: string, path?: string) => string,
): SpeakerPortrait | null {
  const avatarType = characterAvatarType(character);
  if (avatarType !== STATIC_AVATAR_TYPE) {
    const assets = getCharacterAssets(character, avatarType);
    if (assets.model_path) {
      const resolvedModelUrl = resolveModelUrl(assets.model_path);
      const firstStatePath = assets.sprites.find((item) => Boolean(item.path))?.path;
      const resolvedUrl = firstStatePath ? resolveModelUrl(assets.model_path, firstStatePath) : resolvedModelUrl;
      return {
        kind: "model",
        avatarType,
        characterName: character.display_name?.trim() || character.name,
        framing: MINI_AVATAR_MODEL_FRAMING,
        id: character.id || character.name,
        label: character.display_name?.trim() || character.name,
        modelUrl: resolvedModelUrl,
        url: resolvedUrl,
        voiceCharacterName: character.name,
      };
    }
  }
  return resolveCharacterStaticPortrait(character, resolveFileUrl);
}

function resolveStageStaticCrop(sprite: ChatStageSprite, character: Character | undefined): PortraitCrop {
  if (sprite.portraitCrop) {
    return normalizePortraitCrop(sprite.portraitCrop);
  }
  if (character) {
    const spriteIndex = selectCharacterStaticSpriteIndex(character);
    return resolveSpritePortraitCrop(character, spriteIndex >= 0 ? spriteIndex : 0);
  }
  return defaultPortraitCrop;
}

/**
 * Resolves the speaking character's portrait for themes that enable `dialog.speakerPortrait`:
 * 1. On-stage static sprite -> unified `<Portrait>` + `<TransitionMedia>` (lip-sync & expression transitions).
 * 2. On-stage Live2D / VRM / MMD model -> `<CharacterVisual>` (matching MiniAvatarViewport).
 * 3. Off-stage speaker -> fallback to the character catalog's configured model or static sprite + `portrait_crop`.
 */
export function speakerPortraitForDialog(
  sprites: readonly ChatStageSprite[],
  speaker: string | undefined,
  options?: SpeakerPortraitOptions,
): SpeakerPortrait | null {
  const name = compactName(speaker ?? "");
  if (!name || isNarrationSpeaker(name)) {
    return null;
  }

  const matchedCharacter = findMatchingCharacter(options?.characters, name);
  const spriteIndex = sprites.findIndex((candidate) => compactName(chatStageSpriteCharacterName(candidate)) === name);
  if (spriteIndex >= 0) {
    const sprite = sprites[spriteIndex];
    const characterName = chatStageSpriteCharacterName(sprite);
    const avatarType = (sprite.avatarType ?? STATIC_AVATAR_TYPE).trim().toLowerCase() || STATIC_AVATAR_TYPE;
    if (avatarType === STATIC_AVATAR_TYPE && sprite.path) {
      return {
        kind: "static",
        applyMode: sprite.applyMode,
        characterName,
        crop: resolveStageStaticCrop(sprite, matchedCharacter),
        mouthSync: sprite.mouthSync,
        transitions: sprite.transitions,
        url: sprite.path,
        voiceCharacterName: characterName,
      };
    }
    if (avatarType !== STATIC_AVATAR_TYPE && sprite.modelUrl) {
      return {
        kind: "model",
        applyMode: sprite.applyMode,
        avatarType,
        characterName,
        framing: composeMiniAvatarFraming(
          MINI_AVATAR_MODEL_FRAMING,
          options?.runtimeFramingForSprite?.(sprite, spriteIndex),
        ),
        id: sprite.id,
        label: sprite.label,
        modelUrl: sprite.modelUrl,
        mouthSync: sprite.mouthSync,
        stateSequence: sprite.stateSequence,
        transitions: sprite.transitions,
        url: sprite.path ?? "",
        voiceCharacterName: characterName,
      };
    }
  }

  if (!matchedCharacter) {
    return null;
  }
  return resolveCharacterFallbackPortrait(
    matchedCharacter,
    options?.resolveFileUrl ?? fileUrl,
    options?.resolveModelUrl ?? modelFileUrl,
  );
}
