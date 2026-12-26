// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

// The stage controls' styles, split by part; read together in the order chat-stage.css imports them.
const controlsCss: string = ["top-stage-tools", "desktop-resize-handles", "stage-icon-buttons", "controls"]
  .map((name) => readFileSync(`src/features/chat-stage/styles/${name}.css`, "utf8"))
  .join("\n");
const dialogLayerCss: string = readFileSync("src/features/chat-stage/styles/dialog-layer.css", "utf8");
const inputLayerCss: string = readFileSync("src/features/chat-stage/styles/input-layer.css", "utf8");
const mediaLayersCss: string = readFileSync("src/features/chat-stage/styles/media-layers.css", "utf8");
const miniAvatarCss: string = readFileSync("src/features/chat-stage/styles/mini-avatar.css", "utf8");
const optionsLayerCss: string = readFileSync("src/features/chat-stage/styles/options-layer.css", "utf8");
const responsiveCss: string = readFileSync("src/features/chat-stage/styles/responsive.css", "utf8");
const stageLayerHostCss: string = readFileSync("src/features/chat-stage/layers/StageLayerHost.css", "utf8");
const themePickerCss: string = readFileSync("src/features/chat-stage/theme/chat-theme-picker.css", "utf8");
const stageEntryCss: string = readFileSync("src/features/chat-stage/styles/stage-entry.css", "utf8");

describe("chat stage immersive styles", () => {
  it("keeps the player portrait inset and vertically centered inside the dialog", () => {
    const portraitBlock = dialogLayerCss.split(".dialog-layer__player-portrait {")[1]?.split("}")[0] ?? "";
    const layoutBlock =
      dialogLayerCss.split('.dialog-layer-shell[data-player-portrait="true"] {')[1]?.split("}")[0] ?? "";

    expect(portraitBlock).toContain("top: 50%;");
    expect(portraitBlock).toContain("left: var(--player-portrait-inset);");
    expect(portraitBlock).toContain("transform: translateY(-50%);");
    expect(portraitBlock).not.toContain("bottom:");
    expect(layoutBlock).toContain("--player-portrait-height: var(--chat-dialog-height);");
    expect(layoutBlock).toContain("calc(var(--player-portrait-height) - 2 * var(--player-portrait-inset))");
    expect(layoutBlock).toContain(
      "--player-portrait-text-inset: calc(var(--player-portrait-size) + var(--player-portrait-gap));",
    );
  });

  it("preserves the normal nameplate position while reserving portrait space only in the body", () => {
    const nameBlock = dialogLayerCss.split(".dialog-layer__name {")[1]?.split("}")[0] ?? "";
    const bodyBlock =
      dialogLayerCss
        .split('.dialog-layer-shell[data-player-portrait="true"] .dialog-layer__body {')[1]
        ?.split("}")[0] ?? "";

    expect(nameBlock).toContain("left: var(--chat-name-left);");
    expect(nameBlock).toContain("margin: 0;");
    expect(dialogLayerCss).not.toContain('.dialog-layer-shell[data-player-portrait="true"] .dialog-layer__name');
    expect(bodyBlock).toContain("padding-left: var(--player-portrait-text-inset);");
  });

  it("keeps the theme picker shell and scrollable body widths in sync", () => {
    const dialogBlock = themePickerCss.split(".dialog.chat-theme-picker__dialog")[1]?.split("}")[0] ?? "";
    const bodyBlock = themePickerCss.split(".chat-theme-picker__dialog-body")[1]?.split("}")[0] ?? "";

    expect(dialogBlock).toContain("width: min(960px, 100%);");
    expect(dialogBlock).toContain("overflow: hidden;");
    expect(bodyBlock).toContain("min-width: 0;");
    expect(bodyBlock).toContain("overflow: auto;");
    expect(bodyBlock).not.toContain("vw");
  });

  it("reserves enough toolbar width for standalone desktop window controls", () => {
    expect(controlsCss).toMatch(
      /\.top-stage-tools\s*\{[\s\S]*?--top-stage-tools-controls-width:\s*min\(360px, calc\(100vw - 160px\)\);/,
    );
    expect(controlsCss).toMatch(
      /\.top-stage-tools\[data-standalone-desktop="true"\]\s*\{[\s\S]*?--top-stage-tools-controls-width:\s*min\(448px, calc\(100vw - 160px\)\);/,
    );
    expect(controlsCss).toMatch(
      /\.top-stage-tools:is\(:hover, :focus-within\) \.top-stage-tools__controls\s*\{[\s\S]*?max-width:\s*var\(--top-stage-tools-controls-width\);/,
    );
  });

  it("preserves standalone toolbar centering while hidden and with reduced motion", () => {
    const selector = '.top-stage-tools[data-standalone-desktop="true"][data-auto-hide="true"][data-visible="false"]';
    const transforms = controlsCss
      .split(selector)
      .slice(1)
      .map((block) => block.match(/transform:\s*([^;]+);/)?.[1])
      .filter(Boolean);

    expect(transforms).toEqual(["translateX(-50%)", "translateX(-50%)"]);
  });

  it("positions sprites on absolute axes so neighboring sprites can overlap without reflow", () => {
    const layerBlock = mediaLayersCss.split(".sprite-layer {")[1]?.split("}")[0] ?? "";
    const figureBlock = mediaLayersCss.split(".sprite-layer__figure {")[1]?.split("}")[0] ?? "";
    const imageBlock = mediaLayersCss.split(".sprite-layer__image {")[2]?.split("}")[0] ?? "";

    expect(layerBlock).not.toContain("display: flex");
    expect(layerBlock).not.toContain("gap:");
    expect(figureBlock).toContain("position: absolute;");
    expect(figureBlock).toContain("inset: 0;");
    expect(imageBlock).toContain("left: var(--sprite-axis-center);");
    expect(imageBlock).toContain("translate: calc(-50%");
    expect(imageBlock).toContain("chat-stage-sprite-in 340ms ease-out");
    expect(imageBlock).toContain("chat-stage-sprite-slide 360ms");
  });

  it("renders choices as independent modern surfaces without an outer dialog frame", () => {
    const layerBlock = optionsLayerCss.split(".options-layer {")[1]?.split("}")[0] ?? "";
    const buttonBlock = optionsLayerCss.split(".options-layer__button {")[1]?.split("}")[0] ?? "";

    expect(layerBlock).toContain("border: 0;");
    expect(layerBlock).toContain("background: transparent;");
    expect(layerBlock).toContain("box-shadow: none;");
    expect(layerBlock).toContain("backdrop-filter: none;");
    // The option button intentionally has no backdrop-filter blur: filtering a
    // subtree whose ancestor animates in makes Chromium/Edge flash a bright bar for
    // a frame. (The rule's comment still mentions the word, so assert on the value.)
    expect(buttonBlock).not.toContain("backdrop-filter: blur");
    expect(buttonBlock).toContain("transform: none;");
    expect(optionsLayerCss).toContain(".options-layer__item:has(.options-layer__button:hover:not(:disabled))");
    expect(optionsLayerCss).toContain("@keyframes chat-option-enter");
  });

  it("renders component background images as filled nine-slice surfaces", () => {
    const dialogBlock = dialogLayerCss.split(".dialog-layer {")[1]?.split("}")[0] ?? "";
    const nameBlock = dialogLayerCss.split(".dialog-layer__name {")[1]?.split("}")[0] ?? "";
    const optionBlock = optionsLayerCss.split(".options-layer__button {")[1]?.split("}")[0] ?? "";
    const inputBlock = inputLayerCss.split(".input-layer {")[1]?.split("}")[0] ?? "";
    const toolbarBlock = controlsCss.split(".top-stage-tools {")[1]?.split("}")[0] ?? "";
    const dialogToolbarBlock = controlsCss.split(".dialog-stage-controls__surface {")[1]?.split("}")[0] ?? "";

    for (const block of [dialogBlock, nameBlock, optionBlock, inputBlock, toolbarBlock, dialogToolbarBlock]) {
      expect(block).toContain("border-image-source:");
      expect(block).toMatch(/border-image-slice:\s*var\([^;]+\) fill;/);
      expect(block).toContain("border-image-repeat: stretch;");
    }

    expect(dialogBlock).not.toContain("var(--chat-dialog-background-image, none),");
    expect(nameBlock).not.toContain("var(--chat-name-background-image)");
  });

  it("allows the runtime dialog width to override the narrow viewport fallback", () => {
    const responsiveDialogBlock =
      responsiveCss
        .split('.dialog-stack:where(:not(.chat-stage-window[data-standalone-desktop="true"] *)) {')[1]
        ?.split("}")[0] ?? "";

    expect(responsiveDialogBlock).toContain("width: var(--chat-dialog-responsive-width, calc(100vw - 24px));");
    expect(responsiveDialogBlock).toContain("max-width: var(--chat-dialog-responsive-width, calc(100vw - 24px));");
  });

  it("enforces hidden stage layers and readable theme-safe surfaces in mini avatar mode", () => {
    const hiddenBlock = mediaLayersCss.split(".chat-stage__layer--hidden {")[1]?.split("}")[0] ?? "";
    const bubbleBlock = miniAvatarCss.split(".mini-avatar__bubble {")[1]?.split("}")[0] ?? "";
    const bodyBlock = miniAvatarCss.split(".mini-avatar__bubble-body {")[1]?.split("}")[0] ?? "";
    const optionsBlock = miniAvatarCss.split(".mini-avatar__bubble-options {")[1]?.split("}")[0] ?? "";
    const optionButtonBlock = miniAvatarCss.split(".mini-avatar__option-button {")[1]?.split("}")[0] ?? "";

    expect(hiddenBlock).toContain("display: none !important;");
    expect(miniAvatarCss).toContain(".dialog-toolbar-layer");
    expect(bubbleBlock).toContain("width: 308px;");
    expect(bubbleBlock).toContain("max-height: 340px;");
    expect(bodyBlock).toContain("font-size: 15px;");
    expect(optionsBlock).toContain("max-height: 232px;");
    expect(optionButtonBlock).toContain("font-size: 14px;");
    expect(optionButtonBlock).toContain("white-space: normal;");
    expect(miniAvatarCss).toContain("::-webkit-scrollbar-button");
  });

  it("keeps dialog stage controls on a single row with horizontal width adaptation", () => {
    const railBlock = controlsCss.split(".dialog-stage-controls__rail {")[1]?.split("}")[0] ?? "";
    const attachedToolbarBlock = dialogLayerCss.split(".dialog-layer__toolbar {")[1]?.split("}")[0] ?? "";
    const detachedToolbarBlock = dialogLayerCss.split(".dialog-toolbar-layer {")[1]?.split("}")[0] ?? "";

    expect(railBlock).toContain("flex-wrap: nowrap;");
    expect(railBlock).toContain("white-space: nowrap;");
    expect(attachedToolbarBlock).toContain("width: fit-content;");
    expect(detachedToolbarBlock).toContain("width: fit-content;");
    expect(controlsCss).toContain('.dialog-stage-controls[data-density="tight"]');
    // Icon-only buttons apply in compact density; folded rows keep labels until compact is needed.
    expect(controlsCss).toContain('.dialog-stage-controls[data-density="compact"]');
    expect(controlsCss).toContain('.dialog-stage-controls[data-measuring="true"]');
  });

  it("lets framed stage sprites expand beyond their unscaled box while keeping viewport and mini-avatar clipping", () => {
    const layerBlock = mediaLayersCss.split(".sprite-layer {")[1]?.split("}")[0] ?? "";
    const framedSpriteBlock =
      mediaLayersCss.split(".sprite-layer__image.character-visual--framed {")[1]?.split("}")[0] ?? "";
    const miniVisualBlock = miniAvatarCss.split(".mini-avatar__visual {")[1]?.split("}")[0] ?? "";

    expect(layerBlock).toContain("overflow: hidden;");
    expect(framedSpriteBlock).toContain("overflow: visible;");
    expect(miniVisualBlock).toContain("overflow: hidden;");
  });

  it("restores pointer events on hitbox descendants and preserves dialog-hover toolbar reveal inside slot wrappers", () => {
    expect(stageLayerHostCss).toMatch(
      /:where\(\.chat-stage__slot-layer\[data-pointer-mode="hitbox"\]\s+\[data-chat-stage-hitbox="true"\]\)\s*\{\s*pointer-events:\s*auto;\s*\}/,
    );
    expect(stageLayerHostCss).toContain(
      '.chat-stage[data-stage-layered="true"]:has(\n    > .chat-stage__slot-layer[data-stage-layer-id="builtin:dialog-stack"] > .dialog-stack:hover\n  )\n  > .chat-stage__slot-layer[data-stage-layer-id="builtin:dialog-toolbar"]\n  > .dialog-toolbar-layer[data-reveal="hover"]\n  .dialog-stage-controls {',
    );
    expect(stageLayerHostCss).toContain(
      '.chat-stage[data-stage-layered="true"]:has(\n    > .chat-stage__slot-layer[data-stage-layer-id="builtin:dialog-stack"] > .dialog-stack:hover\n  )\n  > .chat-stage__slot-layer[data-stage-layer-id="builtin:dialog-toolbar"]\n  > .dialog-toolbar-layer[data-reveal="hover"]\n  .dialog-stage-controls__surface {',
    );
  });
});

describe("top tools anchors", () => {
  it("keeps the bottom anchors clear of the bottom safe area, not the top one", () => {
    for (const anchor of ["bottom-left", "bottom", "bottom-right"]) {
      const block =
        stageEntryCss.split(`@container style(--chat-top-tools-anchor: ${anchor}) {`)[1]?.split("}")[0] ?? "";
      expect(block).toContain("bottom: var(--stage-safe-bottom) !important;");
      expect(block).not.toContain("--stage-safe-top");
    }
  });
});
