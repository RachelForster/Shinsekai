import { useEffect } from "react";

import { buildAndroidFloatingSprite } from "../../../shared/desktop/androidFloatingSprite";
import {
  isAndroidNativeBridgeAvailable,
  setAndroidChatStageActive,
  updateAndroidFloatingState,
} from "../../../shared/desktop/androidNativeBridge";
import type { PortraitCrop } from "../../../shared/platform/types";
import { stageAssetUrl } from "../chatStageUtils";

interface FloatingSpriteSource {
  characterName?: string | null;
  label?: string | null;
  path?: string | null;
  portraitCrop?: PortraitCrop | null;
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
  const crop = primary?.portraitCrop ?? null;
  const cropX = crop?.x;
  const cropY = crop?.y;
  const cropZoom = crop?.zoom;

  // The overlay only stands in for a chat that is on screen: leaving from other pages shows nothing.
  useEffect(() => {
    if (!isAndroidNativeBridgeAvailable()) {
      return;
    }
    setAndroidChatStageActive(true);
    return () => setAndroidChatStageActive(false);
  }, []);

  useEffect(() => {
    if (!isAndroidNativeBridgeAvailable()) {
      return;
    }
    let cancelled = false;
    // Push text right away; an empty sprite keeps the native side's previous image until the thumbnail is ready.
    updateAndroidFloatingState(characterName, "", speechText);
    const avatarCrop = { x: cropX, y: cropY, zoom: cropZoom };
    void buildAndroidFloatingSprite(spriteUrl, avatarCrop).then((sprite) => {
      if (!cancelled && sprite) {
        updateAndroidFloatingState(characterName, sprite, speechText);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [characterName, cropX, cropY, cropZoom, speechText, spriteUrl]);
}
