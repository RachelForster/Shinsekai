import {
  normalizeVisualFraming,
  visualFramingMinPosition,
  visualFramingMinRatio,
  type VisualFraming,
} from "../../../modules/character-visual";
import { chatStageSpriteCharacterName } from "../state/sprites";
import type { ChatStageSprite } from "../state/types";

export const MINI_AVATAR_HOVER_HIDE_MS = 260;
export const MINI_AVATAR_IDLE_BUBBLE_HIDE_MS = 8000;
export const MINI_AVATAR_DRAG_THRESHOLD_PX = 5;
export const MINI_AVATAR_MODEL_FRAMING: Readonly<VisualFraming> = { heightRatio: 0.32, verticalPosition: 0.06 };

export function composeMiniAvatarFraming(baseFraming: VisualFraming, runtimeFraming?: VisualFraming): VisualFraming {
  const userFraming = normalizeVisualFraming(runtimeFraming);
  if (userFraming.heightRatio >= 1) {
    return baseFraming;
  }
  const userTop = (1 - userFraming.heightRatio) * userFraming.verticalPosition;
  const heightRatio = Math.max(visualFramingMinRatio, userFraming.heightRatio * baseFraming.heightRatio);
  const maxTravel = 1 - heightRatio;
  const top = Math.min(
    maxTravel,
    Math.max(-maxTravel, userTop + Math.max(0, userFraming.heightRatio - heightRatio) * baseFraming.verticalPosition),
  );
  const rawPosition = heightRatio < 1 ? Math.min(1, Math.max(visualFramingMinPosition, top / maxTravel)) : 0;
  return {
    heightRatio,
    verticalPosition: rawPosition === 0 ? 0 : rawPosition,
  };
}

export function speakerNameFallback(
  resolvedName: string,
  dialogCharacterName?: string,
  userDisplayName?: string,
): string {
  if (resolvedName) {
    return resolvedName;
  }
  const candidate = dialogCharacterName?.trim() ?? "";
  return candidate && candidate !== (userDisplayName ?? "").trim() ? candidate : "";
}

export function resolveMiniAvatarSpeaker({
  dialogCharacterName,
  previousSpeakerName,
  sprites,
  thinkingCharacterName,
  userDisplayName,
}: {
  dialogCharacterName?: string;
  previousSpeakerName?: string;
  sprites: readonly ChatStageSprite[];
  thinkingCharacterName?: string;
  userDisplayName?: string;
}): { speakerName: string; sprite?: ChatStageSprite } {
  const user = (userDisplayName ?? "").trim();
  const findSpriteByName = (candidate?: string) => {
    const trimmed = candidate?.trim() ?? "";
    if (!trimmed || trimmed === user) {
      return undefined;
    }
    return sprites.find((sprite) => chatStageSpriteCharacterName(sprite) === trimmed);
  };

  const dialogSprite = findSpriteByName(dialogCharacterName);
  if (dialogSprite) {
    return { speakerName: chatStageSpriteCharacterName(dialogSprite), sprite: dialogSprite };
  }

  const thinkingSprite = findSpriteByName(thinkingCharacterName);
  if (thinkingSprite) {
    return { speakerName: chatStageSpriteCharacterName(thinkingSprite), sprite: thinkingSprite };
  }

  const previousSprite = findSpriteByName(previousSpeakerName);
  if (previousSprite) {
    return { speakerName: chatStageSpriteCharacterName(previousSprite), sprite: previousSprite };
  }

  const latestSprite = sprites.at(-1);
  if (latestSprite) {
    return { speakerName: chatStageSpriteCharacterName(latestSprite), sprite: latestSprite };
  }

  const fallbackName =
    [dialogCharacterName, thinkingCharacterName, previousSpeakerName]
      .map((name) => name?.trim() ?? "")
      .find((name) => name.length > 0 && name !== user) ?? "";

  return { speakerName: fallbackName, sprite: undefined };
}
