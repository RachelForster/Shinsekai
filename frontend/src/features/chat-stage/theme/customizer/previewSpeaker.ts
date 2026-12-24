import { defaultPortraitCrop, normalizePortraitCrop } from "../../../../shared/components/Portrait";
import type { PortraitCrop } from "../../../../shared/platform/types";
import type { StaticSpeakerPortrait } from "../../state/speakerPortrait";
import { HOSHINA_PREVIEW_SPRITE_URL } from "./PreviewStageParts";

/** Matches the saved `portrait_crop` in `assets/starter/hoshina/hoshina.char`. */
export const HOSHINA_PREVIEW_PORTRAIT_CROP: PortraitCrop = { x: 0.5, y: 0.27, zoom: 1.65 };

/**
 * The face the preview's dialog shows for themes with `dialog.speakerPortrait`: the chosen
 * character's sprite and saved `portrait_crop`, or the built-in starter character's crop.
 * None while the sprite is hidden or the line is narration.
 */
export function previewSpeakerPortrait(
  visible: boolean,
  spriteUrl: string | null,
  characterName: string,
  portraitCrop?: PortraitCrop | null,
): StaticSpeakerPortrait | null {
  if (!visible) {
    return null;
  }
  const crop = spriteUrl
    ? normalizePortraitCrop(portraitCrop ?? defaultPortraitCrop)
    : portraitCrop
      ? normalizePortraitCrop(portraitCrop)
      : HOSHINA_PREVIEW_PORTRAIT_CROP;
  return {
    kind: "static",
    characterName,
    crop,
    url: spriteUrl ?? HOSHINA_PREVIEW_SPRITE_URL,
  };
}
