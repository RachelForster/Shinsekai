import { describe, expect, it } from "vitest";

import { speakerPortraitForDialog } from "../../../features/chat-stage/state/speakerPortrait";
import type { ChatStageSprite } from "../../../features/chat-stage/state/types";
import { builtinChatThemeManifests } from "../../../shared/theme/builtinChatThemes";
import { resolveChatTheme } from "../../../shared/theme/chat-theme/resolveChatTheme";
import type { ChatThemeManifest } from "../../../shared/theme/chat-theme/types";

function manifest(tokens: ChatThemeManifest["tokens"]): ChatThemeManifest {
  return { schema: 1, id: "speaker-test", name: { en: "Speaker" }, tokens };
}

function sprite(overrides: Partial<ChatStageSprite>): ChatStageSprite {
  return {
    avatarType: "static",
    id: "sprite-1",
    label: "Rin",
    modelUrl: "",
    path: "/media/rin.png",
    ...overrides,
  };
}

describe("speaker tokens", () => {
  it("turns on the bracketed name line and the speaker portrait only when asked", () => {
    const style = resolveChatTheme(
      manifest({ dialog: { speakerPortrait: true }, name: { decoration: "brackets" } }),
      (rel) => rel,
    ).style;
    expect(style["--chat-dialog-speaker-portrait"]).toBe("on");
    expect(style["--chat-name-brackets"]).toBe("on");
    expect(style["--chat-name-before-display"]).toBe("none");

    const plain = resolveChatTheme(manifest({ dialog: {}, name: { decoration: "none" } }), (rel) => rel).style;
    expect(plain["--chat-dialog-speaker-portrait"]).toBeUndefined();
    expect(plain["--chat-name-brackets"]).toBeUndefined();
  });

  it("docks the status rail top-left and turns the portrait off on a phone in the bundled theme", () => {
    const resolved = resolveChatTheme(builtinChatThemeManifests["kachou-fuugetsu"], (rel) => rel);
    expect(resolved.style["--chat-status-anchor"]).toBe("top-left");
    expect(resolved.style["--chat-dialog-speaker-portrait"]).toBe("on");
    expect({ ...resolved.style, ...resolved.tierStyles?.phone }["--chat-status-anchor"]).toBe("top-left");
    expect({ ...resolved.style, ...resolved.tierStyles?.phone }["--chat-top-tools-anchor"]).toBe("top-left");
    expect(resolved.tierStyles?.phone?.["--chat-dialog-speaker-portrait"]).toBe("initial");
  });
});

describe("speakerPortraitForDialog", () => {
  it("cuts the face from the speaker's picture sprite", () => {
    const crop = { x: 0.4, y: 0.25, zoom: 2 };
    expect(
      speakerPortraitForDialog(
        [sprite({ characterName: "Mio" }), sprite({ characterName: "Rin", portraitCrop: crop })],
        " Rin ",
      ),
    ).toEqual({ characterName: "Rin", url: "/media/rin.png", crop });
  });

  it("gives nothing for narration, an absent speaker or a model sprite", () => {
    const sprites = [sprite({ characterName: "Rin" }), sprite({ avatarType: "live2d", characterName: "Mio" })];
    expect(speakerPortraitForDialog(sprites, "")).toBeNull();
    expect(speakerPortraitForDialog(sprites, "Kai")).toBeNull();
    expect(speakerPortraitForDialog(sprites, "Mio")).toBeNull();
  });
});
