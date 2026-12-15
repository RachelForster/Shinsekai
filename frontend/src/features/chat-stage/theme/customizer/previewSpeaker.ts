import type { PlayerPortrait } from "../../../../shared/platform/types";
import { HOSHINA_PREVIEW_SPRITE_URL } from "./PreviewStageParts";

/** A face crop that frames the head of a standing full-body picture. */
const PREVIEW_SPEAKER_CROP = { x: 0.5, y: 0.17, zoom: 2 };

/**
 * The face the preview's dialog shows for themes with `dialog.speakerPortrait`: the preview's own
 * character, or the built-in one. None while the sprite is hidden or the line is narration.
 */
export function previewSpeakerPortrait(
  visible: boolean,
  spriteUrl: string | null,
  characterName: string,
): PlayerPortrait | null {
  return visible ? { characterName, crop: PREVIEW_SPEAKER_CROP, url: spriteUrl ?? HOSHINA_PREVIEW_SPRITE_URL } : null;
}
