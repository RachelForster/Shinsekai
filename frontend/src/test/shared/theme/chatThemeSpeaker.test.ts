import { describe, expect, it } from "vitest";

import type { Character } from "../../../entities/config/types";
import { MINI_AVATAR_MODEL_FRAMING } from "../../../features/chat-stage/components/miniAvatarDisplay";
import { speakerPortraitForDialog } from "../../../features/chat-stage/state/speakerPortrait";
import type { ChatStageSprite } from "../../../features/chat-stage/state/types";
import { checkPreviewCharacter } from "../../../features/chat-stage/theme/customizer/previewCharacter";
import {
  HOSHINA_PREVIEW_PORTRAIT_CROP,
  previewSpeakerPortrait,
} from "../../../features/chat-stage/theme/customizer/previewSpeaker";
import { HOSHINA_PREVIEW_SPRITE_URL } from "../../../features/chat-stage/theme/customizer/PreviewStageParts";
import { defaultPortraitCrop } from "../../../shared/components/Portrait";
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

function character(overrides: Partial<Character>): Character {
  return {
    avatar_type: "static",
    avatars: {},
    character_setting: "",
    color: "#ffffff",
    emotion_tags: "",
    name: "Rin",
    pronunciation_map: {},
    speech_speed: 1,
    speech_volume: 1,
    sprite_prefix: "",
    sprite_scale: 1,
    sprites: [],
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
  it("cuts the face from an on-stage static sprite and preserves lip-sync / transitions", () => {
    const crop = { x: 0.4, y: 0.25, zoom: 2 };
    const transitions = [{ fromUrl: "/media/rin_idle.png", url: "/media/rin_smile.webm" }];
    expect(
      speakerPortraitForDialog(
        [
          sprite({ characterName: "Mio" }),
          sprite({
            applyMode: "play",
            characterName: "Rin",
            mouthSync: "/media/rin.mouth.json",
            portraitCrop: crop,
            transitions,
          }),
        ],
        " Rin ",
      ),
    ).toEqual({
      applyMode: "play",
      characterName: "Rin",
      crop,
      kind: "static",
      mouthSync: "/media/rin.mouth.json",
      transitions,
      url: "/media/rin.png",
      voiceCharacterName: "Rin",
    });
  });

  it("falls back to defaultPortraitCrop when an on-stage static sprite has no saved crop", () => {
    expect(speakerPortraitForDialog([sprite({ characterName: "Rin" })], "Rin")).toMatchObject({
      characterName: "Rin",
      crop: defaultPortraitCrop,
      kind: "static",
      url: "/media/rin.png",
    });
  });

  it("returns a model speaker portrait for on-stage Live2D / VRM / MMD sprites", () => {
    const modelSprite = sprite({
      applyMode: "play",
      avatarType: "live2d",
      characterName: "Mio",
      id: "mio-l2d",
      label: "Mio",
      modelUrl: "/api/avatar/file?model_path=mio.model3.json&path=mio.model3.json",
      path: "/api/avatar/file?model_path=mio.model3.json&path=happy.exp3.json",
      stateSequence: 3,
    });
    expect(speakerPortraitForDialog([modelSprite], "Mio")).toEqual({
      applyMode: "play",
      avatarType: "live2d",
      characterName: "Mio",
      framing: MINI_AVATAR_MODEL_FRAMING,
      id: "mio-l2d",
      kind: "model",
      label: "Mio",
      modelUrl: modelSprite.modelUrl,
      mouthSync: undefined,
      stateSequence: 3,
      transitions: undefined,
      url: modelSprite.path,
      voiceCharacterName: "Mio",
    });
  });

  it("falls back to the character catalog for off-stage static and model speakers", () => {
    const staticOffStage = character({
      name: "Sora",
      portrait_crop: { x: 0.48, y: 0.22, zoom: 1.8 },
      portrait_sprite_index: 1,
      sprites: [
        { path: "sprites/sora_0.png" },
        {
          mouth_sync: "sprites/sora_1.mouth.json",
          path: "sprites/sora_1.png",
          portrait_crop: { x: 0.52, y: 0.19, zoom: 2.2 },
        },
      ],
    });
    const modelOffStage = character({
      avatar_type: "vrm",
      avatars: {
        vrm: {
          emotion_tags: "",
          model_path: "models/kuro/kuro.vrm",
          sprites: [{ path: "models/kuro/smile.json" }],
        },
      },
      name: "Kuro",
    });

    expect(
      speakerPortraitForDialog([], "Sora", {
        characters: [staticOffStage, modelOffStage],
        resolveFileUrl: (rel) => `/file/${rel}`,
        resolveModelUrl: (modelPath, rel) => `/model/${modelPath}:${rel ?? ""}`,
      }),
    ).toEqual({
      characterName: "Sora",
      crop: { x: 0.52, y: 0.19, zoom: 2.2 },
      kind: "static",
      mouthSync: "/file/sprites/sora_1.mouth.json",
      url: "/file/sprites/sora_1.png",
      voiceCharacterName: "Sora",
    });

    expect(
      speakerPortraitForDialog([], "Kuro", {
        characters: [staticOffStage, modelOffStage],
        resolveFileUrl: (rel) => `/file/${rel}`,
        resolveModelUrl: (modelPath, rel) => `/model/${modelPath}:${rel ?? ""}`,
      }),
    ).toMatchObject({
      avatarType: "vrm",
      characterName: "Kuro",
      framing: MINI_AVATAR_MODEL_FRAMING,
      kind: "model",
      modelUrl: "/model/models/kuro/kuro.vrm:",
      url: "/model/models/kuro/kuro.vrm:models/kuro/smile.json",
    });
  });

  it("gives nothing for narration or an unknown absent speaker", () => {
    const sprites = [sprite({ characterName: "Rin" })];
    expect(speakerPortraitForDialog(sprites, "")).toBeNull();
    expect(speakerPortraitForDialog(sprites, "NARR")).toBeNull();
    expect(speakerPortraitForDialog(sprites, "旁白")).toBeNull();
    expect(speakerPortraitForDialog(sprites, "Kai")).toBeNull();
  });
});

describe("theme preview speaker portrait crop", () => {
  it("resolves saved sprite/character portrait_crop per outfit group and falls back to defaultPortraitCrop", () => {
    const customChar = character({
      default_sprite_group: "winter",
      name: "Hana",
      portrait_crop: { x: 0.45, y: 0.24, zoom: 1.5 },
      sprites: [
        { group: "summer", path: "hana_summer.png" },
        { group: "winter", path: "hana_winter.png", portrait_crop: { x: 0.55, y: 0.18, zoom: 2.1 } },
      ],
    });
    const checked = checkPreviewCharacter(customChar, "Hana");
    expect(checked.spritePath()).toBe("hana_winter.png");
    expect(checked.portraitCrop()).toEqual({ x: 0.55, y: 0.18, zoom: 2.1 });
    expect(checked.portraitCrop("summer")).toEqual({ x: 0.45, y: 0.24, zoom: 1.5 });

    const plainChar = character({
      name: "Aoi",
      sprites: [{ path: "aoi.png" }],
    });
    expect(checkPreviewCharacter(plainChar, "Aoi").portraitCrop()).toEqual(defaultPortraitCrop);
  });

  it("uses character crop for custom sprites, starter Hoshina crop for built-in fallback, and defaultPortraitCrop when omitted", () => {
    expect(previewSpeakerPortrait(false, "/custom.png", "Hana", { x: 0.4, y: 0.2, zoom: 2 })).toBeNull();
    expect(previewSpeakerPortrait(true, "/custom.png", "Hana", { x: 0.4, y: 0.2, zoom: 2 })).toEqual({
      characterName: "Hana",
      crop: { x: 0.4, y: 0.2, zoom: 2 },
      kind: "static",
      url: "/custom.png",
    });
    expect(previewSpeakerPortrait(true, "/custom.png", "Hana")).toEqual({
      characterName: "Hana",
      crop: defaultPortraitCrop,
      kind: "static",
      url: "/custom.png",
    });
    expect(previewSpeakerPortrait(true, null, "Hoshina")).toEqual({
      characterName: "Hoshina",
      crop: HOSHINA_PREVIEW_PORTRAIT_CROP,
      kind: "static",
      url: HOSHINA_PREVIEW_SPRITE_URL,
    });
  });
});
