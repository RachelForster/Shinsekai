// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  MINI_AVATAR_DRAG_THRESHOLD_PX,
  MINI_AVATAR_HOVER_HIDE_MS,
  MINI_AVATAR_IDLE_BUBBLE_HIDE_MS,
  MINI_AVATAR_MODEL_FRAMING,
  composeMiniAvatarFraming,
  resolveMiniAvatarSpeaker,
  speakerNameFallback,
} from "../../../features/chat-stage/components/miniAvatarDisplay";
import type { ChatStageSprite } from "../../../features/chat-stage/state/types";
import { visualFramingMinRatio } from "../../../modules/character-visual";

const SPLIT_HOOK_AND_HELPER_PATHS = [
  "src/features/chat-stage/components/miniAvatarDisplay.ts",
  "src/features/chat-stage/components/MiniAvatarViewport.tsx",
  "src/features/chat-stage/components/MiniAvatarRadialControls.tsx",
  "src/features/chat-stage/components/MiniAvatarSpeechBubble.tsx",
  "src/features/chat-stage/components/MiniAvatarInputBar.tsx",
  "src/features/chat-stage/hooks/useMiniAvatarBubbleContent.ts",
  "src/features/chat-stage/hooks/useMiniAvatarHoverState.ts",
  "src/features/chat-stage/hooks/useMiniAvatarDrag.ts",
  "src/features/chat-stage/hooks/useMiniAvatarInputPinning.ts",
  "src/features/chat-stage/hooks/useMiniAvatarShortcuts.ts",
] as const;

const mioSprite: ChatStageSprite = {
  avatarType: "static",
  characterName: "Mio",
  id: "mio",
  label: "Mio",
  modelUrl: "",
  path: "http://127.0.0.1:8787/api/media?path=mio.png",
  slot: 0,
};

const aoiSprite: ChatStageSprite = {
  avatarType: "static",
  characterName: "Aoi",
  id: "aoi",
  label: "Aoi",
  modelUrl: "",
  path: "http://127.0.0.1:8787/api/media?path=aoi.png",
  slot: 1,
};

describe("MiniAvatarStage split structure", () => {
  it("keeps extracted hooks and child components concise and MiniAvatarStage well below 500 lines", () => {
    for (const relPath of SPLIT_HOOK_AND_HELPER_PATHS) {
      const lines = readFileSync(relPath, "utf8").split(/\r?\n/).length;
      expect(lines, `${relPath} exceeded extracted module budget`).toBeLessThanOrEqual(260);
    }

    const shellLines = readFileSync("src/features/chat-stage/components/MiniAvatarStage.tsx", "utf8").split(
      /\r?\n/,
    ).length;
    expect(shellLines).toBeLessThanOrEqual(450);
  });
});

describe("miniAvatarDisplay helpers", () => {
  it("exposes expected timing, drag threshold, and framing defaults", () => {
    expect(MINI_AVATAR_HOVER_HIDE_MS).toBe(260);
    expect(MINI_AVATAR_IDLE_BUBBLE_HIDE_MS).toBe(8000);
    expect(MINI_AVATAR_DRAG_THRESHOLD_PX).toBe(5);
    expect(MINI_AVATAR_MODEL_FRAMING).toEqual({ heightRatio: 0.32, verticalPosition: 0.06 });
  });

  it("composes runtime framing onto base mini-avatar framing", () => {
    expect(composeMiniAvatarFraming(MINI_AVATAR_MODEL_FRAMING)).toEqual(MINI_AVATAR_MODEL_FRAMING);
    const composed = composeMiniAvatarFraming(MINI_AVATAR_MODEL_FRAMING, {
      heightRatio: 0.8,
      verticalPosition: 0.2,
    });
    expect(composed.heightRatio).toBeCloseTo(0.256, 5);
    expect(composed.verticalPosition).toBeGreaterThan(0);

    const clamped = composeMiniAvatarFraming(MINI_AVATAR_MODEL_FRAMING, {
      heightRatio: 0.5,
      verticalPosition: 0.2,
    });
    expect(clamped.heightRatio).toBeCloseTo(visualFramingMinRatio, 5);
  });

  it("resolves speaker priority from dialog, thinking, previous, latest sprite, and non-user fallback", () => {
    const resolvedDialog = resolveMiniAvatarSpeaker({
      dialogCharacterName: "Aoi",
      previousSpeakerName: "Mio",
      sprites: [mioSprite, aoiSprite],
      thinkingCharacterName: "Mio",
      userDisplayName: "Player",
    });
    expect(resolvedDialog.speakerName).toBe("Aoi");
    expect(resolvedDialog.sprite?.id).toBe("aoi");

    const resolvedUserDialog = resolveMiniAvatarSpeaker({
      dialogCharacterName: "Player",
      previousSpeakerName: "Mio",
      sprites: [mioSprite, aoiSprite],
      thinkingCharacterName: "Aoi",
      userDisplayName: "Player",
    });
    expect(resolvedUserDialog.speakerName).toBe("Aoi");
    expect(resolvedUserDialog.sprite?.id).toBe("aoi");

    const resolvedFallback = resolveMiniAvatarSpeaker({
      dialogCharacterName: "Player",
      previousSpeakerName: "Guest",
      sprites: [],
      userDisplayName: "Player",
    });
    expect(resolvedFallback).toEqual({ speakerName: "Guest", sprite: undefined });

    expect(speakerNameFallback("", "Player", "Player")).toBe("");
    expect(speakerNameFallback("", "Mio", "Player")).toBe("Mio");
  });
});
