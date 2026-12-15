import { STATIC_AVATAR_TYPE } from "../../../modules/character-visual";
import type { PlayerPortrait } from "../../../shared/platform/types";
import { chatStageSpriteCharacterName } from "./sprites";
import type { ChatStageSprite } from "./types";

const compactName = (value: string) => value.replace(/\s+/gu, "");

/**
 * The speaking character's face, cut from the sprite they show on stage, for themes that put it at the
 * dialog's lower left. Only a picture sprite gives one; a Live2D or 3D model has no still to crop.
 */
export function speakerPortraitForDialog(
  sprites: readonly ChatStageSprite[],
  speaker: string | undefined,
): PlayerPortrait | null {
  const name = compactName(speaker ?? "");
  if (!name) return null;
  const sprite = sprites.find((candidate) => compactName(chatStageSpriteCharacterName(candidate)) === name);
  if (!sprite?.path) return null;
  const avatarType = (sprite.avatarType ?? STATIC_AVATAR_TYPE).trim().toLowerCase() || STATIC_AVATAR_TYPE;
  if (avatarType !== STATIC_AVATAR_TYPE) return null;
  return {
    characterName: chatStageSpriteCharacterName(sprite),
    url: sprite.path,
    crop: sprite.portraitCrop ?? { x: 0.5, y: 0.2, zoom: 1 },
  };
}
