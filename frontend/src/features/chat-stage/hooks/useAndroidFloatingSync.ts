import { useEffect } from "react";

import { buildAndroidFloatingSprite } from "../../../shared/desktop/androidFloatingSprite";
import {
  isAndroidNativeBridgeAvailable,
  updateAndroidFloatingState,
} from "../../../shared/desktop/androidNativeBridge";
import { stageAssetUrl } from "../chatStageUtils";

interface FloatingSpriteSource {
  characterName?: string | null;
  label?: string | null;
  path?: string | null;
}

interface UseAndroidFloatingSyncOptions {
  dialogCharacterName?: string | null;
  dialogText?: string | null;
  sprites: readonly FloatingSpriteSource[];
}

/** Mirrors the speaking character and latest line into the Android floating mini-avatar overlay. */
export function useAndroidFloatingSync({ dialogCharacterName, dialogText, sprites }: UseAndroidFloatingSyncOptions) {
  const primary = sprites[0];
  const characterName =
    dialogCharacterName?.trim() || primary?.characterName?.trim() || primary?.label?.trim() || "Shinsekai";
  const spriteUrl = primary?.path ? stageAssetUrl(primary.path) : "";
  const speechText = (dialogText ?? "").trim();

  useEffect(() => {
    if (!isAndroidNativeBridgeAvailable()) {
      return;
    }
    let cancelled = false;
    // Push text right away; an empty sprite keeps the native side's previous image until the thumbnail is ready.
    updateAndroidFloatingState(characterName, "", speechText);
    void buildAndroidFloatingSprite(spriteUrl).then((sprite) => {
      if (!cancelled && sprite) {
        updateAndroidFloatingState(characterName, sprite, speechText);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [characterName, speechText, spriteUrl]);
}
