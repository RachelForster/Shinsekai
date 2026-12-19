import type { ChatStageStyle } from "../chatChromeTheme";
import {
  clampNumber,
  isSafeCssValue,
  nineSliceCssValue,
  nineSliceWidthCssValue,
  normalizeNineSlice,
  quotedFontFamily,
  resolveThemeAssetUrl,
  setFloatVar,
  setIntegerVar,
  setPxVar,
  setStyleVar,
  setVhClampVar,
  setVhVar,
  setVwClampVar,
} from "./sanitize";
import type { ChatThemeTokens, FrameVisualBlock, ResolvedChatTheme, VisualBlock } from "./types";

function applyFrameVisualBlock(
  style: ChatStageStyle,
  prefix: string,
  frame: FrameVisualBlock,
  assetUrl?: (rel: string) => string,
) {
  const frameImage = assetUrl && frame.frameImage ? resolveThemeAssetUrl(frame.frameImage, assetUrl) : "";
  const slice = frame.frameSlice === undefined ? (frameImage ? 32 : undefined) : normalizeNineSlice(frame.frameSlice);
  const width =
    frame.frameWidthPx === undefined
      ? frameImage
        ? nineSliceWidthCssValue(slice ?? 32)
        : undefined
      : `${clampNumber(frame.frameWidthPx, 32, 0, 96)}px`;
  const outset =
    frame.frameOutsetPx === undefined ? (frameImage ? 0 : undefined) : clampNumber(frame.frameOutsetPx, 0, 0, 96);

  if (frameImage) {
    style[`--chat-${prefix}-frame-image`] = `url("${frameImage}")`;
  }
  if (slice !== undefined) {
    style[`--chat-${prefix}-frame-slice`] = nineSliceCssValue(slice);
  }
  if (width !== undefined) {
    style[`--chat-${prefix}-frame-width`] = width;
  }
  if (outset !== undefined) {
    style[`--chat-${prefix}-frame-outset`] = `${outset}px`;
  }
  if (frameImage) {
    const legacySlice = slice ?? 32;
    style[`--chat-${prefix}-frame`] =
      `url("${frameImage}") ${nineSliceCssValue(legacySlice)} fill / ${width ?? nineSliceWidthCssValue(legacySlice)} stretch`;
  }
}

function applyNineSliceBackground(style: ChatStageStyle, prefix: string, block: FrameVisualBlock) {
  const slice = normalizeNineSlice(block.backgroundSlice ?? block.frameSlice);
  const width =
    block.frameWidthPx === undefined
      ? nineSliceWidthCssValue(slice)
      : `${clampNumber(block.frameWidthPx, 32, 0, 96)}px`;
  const outset = clampNumber(block.frameOutsetPx, 0, 0, 96);

  style[`--chat-${prefix}-background-slice`] = nineSliceCssValue(slice);
  style[`--chat-${prefix}-background-width`] = width;
  style[`--chat-${prefix}-background-outset`] = `${outset}px`;
}

export function applyVisualBlock(
  style: ChatStageStyle,
  prefix: string,
  block?: VisualBlock | null,
  assetUrl?: (rel: string) => string,
  allowFrame = false,
) {
  if (!block) {
    return;
  }
  setStyleVar(style, `--chat-${prefix}-background`, block.background);
  if (assetUrl && block.backgroundImage) {
    const backgroundImage = resolveThemeAssetUrl(block.backgroundImage, assetUrl);
    if (backgroundImage) {
      style[`--chat-${prefix}-background-image`] = `url("${backgroundImage}")`;
      if (allowFrame) {
        applyNineSliceBackground(style, prefix, block as FrameVisualBlock);
      }
    }
  }
  const frame = allowFrame ? (block as FrameVisualBlock) : undefined;
  if (frame) {
    applyFrameVisualBlock(style, prefix, frame, assetUrl);
  }
  setStyleVar(style, `--chat-${prefix}-border-color`, block.borderColor);
  setStyleVar(style, `--chat-${prefix}-border-radius`, block.borderRadius);
  setStyleVar(style, `--chat-${prefix}-color`, block.color);
  setStyleVar(style, `--chat-${prefix}-box-shadow`, block.boxShadow);
  if (typeof block.padding === "number") {
    style[`--chat-${prefix}-padding`] = `${clampNumber(block.padding, 40, 8, 72)}px`;
  }
}

export function resolveDialogTokens(style: ChatStageStyle, tokens: ChatThemeTokens, assetUrl: (rel: string) => string) {
  const dialog = tokens.dialog;
  applyVisualBlock(style, "dialog", dialog, assetUrl, true);
  if (typeof dialog?.padding === "number") {
    style["--chat-dialog-padding-inline"] = style["--chat-dialog-padding"];
  }
  if (typeof dialog?.paddingInlinePx === "number") {
    style["--chat-dialog-padding-inline"] = `${clampNumber(dialog.paddingInlinePx, 64, 8, 128)}px`;
  }
  if (typeof dialog?.heightPx === "number" || dialog?.chrome === "none") {
    style["--chat-dialog-height"] = `${clampNumber(dialog?.heightPx, 156, 96, 260)}px`;
    style["--chat-dialog-body-height"] = "100%";
    style["--chat-dialog-body-min-height"] = "0px";
  }
  if (dialog?.chrome === "none") {
    style["--chat-dialog-backdrop-filter"] = "none";
    style["--chat-dialog-actions-border"] = "0 solid transparent";
    style["--chat-dialog-body-max-height"] = "none";
    style["--chat-dialog-body-overflow"] = "auto";
    style["--chat-dialog-body-scrollbar-gutter"] = "auto";
    style["--chat-dialog-border"] = "0 solid transparent";
    style["--chat-dialog-min-height"] = "0px";
    style["--chat-dialog-toolbar-gap"] = "10px";
    style["--chat-dialog-toolbar-padding-bottom"] = "0px";
    style["--chat-sheen"] = "none";
  }
  if (typeof dialog?.backdropBlurPx === "number") {
    const blur = Math.round(clampNumber(dialog.backdropBlurPx, 14, 0, 32));
    style["--chat-dialog-backdrop-filter"] = blur <= 0 ? "none" : `blur(${blur}px) saturate(1.05)`;
  }
  if (dialog?.sheen === "none") {
    style["--chat-sheen"] = "none";
  }
  if (typeof dialog?.nameInputGapVh === "number") {
    setVhClampVar(style, "--chat-dialog-name-input-gap", dialog.nameInputGapVh, 12, 32, 84, 180);
    style["--chat-dialog-stack-bottom"] =
      "calc(var(--stage-control-stack-height) + var(--chat-dialog-name-input-gap) - var(--chat-dialog-height) - var(--chat-name-line-offset) - var(--chat-dialog-offset-y))";
  }
  if (dialog?.bleed === true) {
    style["--chat-dock-bleed"] = "on";
  }
  if (dialog?.speakerPortrait === true) {
    style["--chat-dialog-speaker-portrait"] = "on";
  }
  if (typeof dialog?.widthPct === "number") {
    style["--chat-dialog-width"] = `min(${clampNumber(dialog.widthPct, 86, 30, 100)}vw, 980px)`;
  }
  if (typeof dialog?.offsetY === "number") {
    style["--chat-dialog-offset-y"] = `${clampNumber(dialog.offsetY, 0, -240, 240)}px`;
  }
  if (
    dialog?.textAlign === "left" ||
    dialog?.textAlign === "center" ||
    dialog?.textAlign === "right" ||
    dialog?.textAlign === "justify"
  ) {
    style["--chat-dialog-text-theme-align"] = dialog.textAlign;
  }
  if (isSafeCssValue(dialog?.color)) {
    style["--chat-dialog-text-theme-color"] = dialog.color.trim();
  }
  if (typeof tokens.global?.fontFamily === "string") {
    const fontFamily = quotedFontFamily(tokens.global.fontFamily);
    if (fontFamily) {
      style["--chat-dialog-text-theme-font-family"] = fontFamily;
      style["--chat-name-theme-font-family"] = fontFamily;
    }
  }
  setPxVar(style, "--chat-dialog-text-theme-font-size", dialog?.textSizePx, 17, 12, 64);
  setIntegerVar(style, "--chat-dialog-text-theme-font-weight", dialog?.textWeight, 400, 300, 900);
  setFloatVar(style, "--chat-dialog-line-height", dialog?.lineHeight, 1.9, 1.2, 2.4, 2);
  setFloatVar(style, "--chat-dialog-letter-spacing", dialog?.letterSpacingEm, 0.01, -0.02, 0.15, 3, "em");
  setStyleVar(style, "--chat-dialog-text-shadow", dialog?.textShadow);
  setStyleVar(style, "--chat-ctc-color", dialog?.ctcColor);
}

export function resolveOptionsTokens(
  style: ChatStageStyle,
  tokens: ChatThemeTokens,
  assetUrl: (rel: string) => string,
) {
  const options = tokens.options;
  const dialog = tokens.dialog;
  applyVisualBlock(style, "option", options, assetUrl, true);
  applyVisualBlock(style, "option-active", options?.active, assetUrl);
  applyVisualBlock(style, "option-hover", options?.hover, assetUrl);
  if (options?.hover?.boxShadow === "none") {
    style["--chat-option-hover-base-shadow"] = "none";
  }
  if (options?.active?.boxShadow === "none") {
    style["--chat-option-focus-outline"] = "none";
  }
  if (isSafeCssValue(options?.color)) {
    style["--chat-options-color"] = options.color;
  }
  if (typeof options?.gap === "number") {
    style["--chat-options-gap"] = `${clampNumber(options.gap, 10, 0, 36)}px`;
  }
  if (options?.placement === "right") {
    style["--chat-options-left"] = "calc(100% - var(--stage-safe-x))";
    style["--chat-options-bottom"] =
      typeof dialog?.nameInputGapVh === "number"
        ? "calc(var(--stage-control-stack-height) + var(--chat-dialog-name-input-gap) + var(--chat-options-name-clearance))"
        : "calc(var(--stage-control-stack-height) + var(--chat-dialog-toolbar-reserved-height) + var(--chat-dialog-height) + var(--chat-options-name-clearance) - var(--chat-dialog-offset-y))";
    style["--chat-options-top"] = "auto";
    style["--chat-options-transform"] = "translateX(-100%)";
  }
  setPxVar(style, "--chat-options-width", options?.widthPx, 460, 260, 720);
  if (options?.widthMode === "content") {
    style["--chat-options-width"] = "max-content";
    setVwClampVar(style, "--chat-options-min-width", options.minWidthVw, 12, 42, 320, 720);
    if (typeof options.maxWidthVw === "number") {
      const vw = Number(clampNumber(options.maxWidthVw, 42, 20, 60).toFixed(2));
      style["--chat-options-max-width"] = `min(${vw}vw, 760px, calc(100vw - 32px))`;
    }
    style["--chat-options-mobile-left"] = "var(--chat-options-left)";
    style["--chat-options-mobile-max-width"] = "calc(100vw - 24px)";
    style["--chat-options-mobile-min-width"] = "min(var(--chat-options-min-width), calc(100vw - 24px))";
    style["--chat-options-mobile-right"] = "auto";
    style["--chat-options-mobile-transform"] = "var(--chat-options-transform)";
    style["--chat-options-mobile-width"] = "var(--chat-options-width)";
  }
  setPxVar(style, "--chat-option-min-height", options?.minHeightPx, 46, 36, 96);
  setVhClampVar(style, "--chat-option-min-height", options?.minHeightVh, 3, 8, 36, 96);
  setVhVar(style, "--chat-options-name-clearance", options?.nameClearanceVh, 2, 12);
  setPxVar(style, "--chat-option-font-size", options?.textSizePx, 16, 12, 64);
  setVhClampVar(style, "--chat-option-font-size", options?.textSizeVh, 1, 4, 18, 32);
  setIntegerVar(style, "--chat-option-font-weight", options?.textWeight, 600, 300, 900);
  setStyleVar(style, "--chat-option-text-shadow", options?.textShadow);
  if (options?.icon === "chat") {
    style["--chat-option-icon-opacity"] = "1";
    style["--chat-option-icon-size"] = "clamp(28px, 3.78svh, 38px)";
    style["--chat-option-justify-content"] = "flex-start";
    style["--chat-option-padding"] = "8px 18px 8px 60px";
    style["--chat-option-text-align"] = "left";
  }
}

export function resolveInputAndSendTokens(
  style: ChatStageStyle,
  tokens: ChatThemeTokens,
  assetUrl: (rel: string) => string,
  controlArtwork: NonNullable<ResolvedChatTheme["controlArtwork"]>,
) {
  const input = tokens.input;
  if (typeof input?.bottomInsetPx === "number") {
    style["--stage-safe-bottom"] = `max(${clampNumber(input.bottomInsetPx, 12, 0, 96)}px, env(safe-area-inset-bottom))`;
  }
  if (input?.microphoneImage) {
    const microphoneImage = resolveThemeAssetUrl(input.microphoneImage, assetUrl);
    if (microphoneImage) {
      style["--chat-input-microphone-image"] = `url("${microphoneImage}")`;
      controlArtwork.microphone = microphoneImage;
    }
  }
  if (input?.layout === "pill") {
    style["--chat-input-layout"] = "pill";
    style["--chat-input-max-width"] = `${clampNumber(input.maxWidthPx, 640, 320, 900)}px`;
    style["--stage-input-height"] = "calc(var(--chat-input-button-size) + clamp(14px, 1.8svh, 18px))";
    style["--chat-input-border-color"] = "transparent";
    style["--chat-input-border-radius"] = "calc(var(--stage-input-height) / 2)";
    style["--chat-send-background"] = "transparent";
    style["--chat-send-border-color"] = "transparent";
    style["--chat-send-border-radius"] = "50%";
    style["--chat-send-box-shadow"] = "none";
    style["--chat-send-color"] = "var(--chat-input-color, #fff)";
    style["--chat-send-sheen"] = "none";
    style["--chat-input-field-background"] = "transparent";
    style["--chat-input-field-border-radius"] = "0px";
    style["--chat-input-field-display"] = "contents";
    style["--chat-input-field-position"] = "static";
    style["--chat-input-gap"] = "clamp(8px, 1.2vw, 14px)";
    style["--chat-input-grid-template-columns"] = "var(--chat-input-button-size) minmax(0, 1fr) auto";
    style["--chat-input-padding"] = "clamp(7px, 0.9svh, 9px) clamp(9px, 1.2svh, 12px)";
    style["--chat-input-panel-display"] = "grid";
    style["--chat-input-pill-control-display"] = "inline-flex";
    style["--chat-input-send-display"] = "none";
    style["--chat-input-textarea-font-size"] = "clamp(17px, 2svh, 22px)";
    style["--chat-input-textarea-max-height"] = "48px";
    style["--chat-input-textarea-min-height"] = "42px";
    style["--chat-input-textarea-padding-right"] = "0px";
    style["--chat-input-voice-stack-display"] = "none";
  }
  if (input?.sendPlacement === "inside" && input?.layout !== "pill") {
    style["--chat-input-grid-template-columns"] = "minmax(0, 1fr) auto 38px";
    style["--chat-input-field-display"] = "block";
    style["--chat-input-field-position"] = "relative";
    style["--chat-input-textarea-padding-right"] = "56px";
    style["--chat-send-active-transform"] = "translateY(-50%)";
    style["--chat-send-border-color"] = "transparent";
    style["--chat-send-box-shadow"] = "none";
    style["--chat-send-height"] = "36px";
    style["--chat-send-hover-sheen"] = "none";
    style["--chat-send-hover-transform"] = "translateY(-50%)";
    style["--chat-send-icon-size"] = "18px";
    style["--chat-send-label-display"] = "none";
    style["--chat-send-min-height"] = "36px";
    style["--chat-send-min-width"] = "36px";
    style["--chat-send-padding"] = "0";
    style["--chat-send-position"] = "absolute";
    style["--chat-send-right"] = "11px";
    style["--chat-send-sheen"] = "none";
    style["--chat-send-top"] = "50%";
    style["--chat-send-transform"] = "translateY(-50%)";
    style["--chat-send-width"] = "36px";
  }
  applyVisualBlock(style, "input", input, assetUrl, true);
  if (isSafeCssValue(input?.fieldBackground)) {
    style["--chat-input-field-background"] = input.fieldBackground;
  }
  if (input?.fieldStyle === "line" || input?.fieldStyle === "soft" || input?.fieldStyle === "script") {
    style["--chat-input-field-style"] = input.fieldStyle;
  }
  setStyleVar(style, "--chat-input-line-color", input?.lineColor);
  if (isSafeCssValue(input?.fieldBorderRadius)) {
    style["--chat-input-field-border-radius"] = input.fieldBorderRadius;
  }
  if (typeof input?.maxWidthPx === "number") {
    style["--chat-input-max-width"] = `${clampNumber(input.maxWidthPx, 640, 320, 900)}px`;
  }

  applyVisualBlock(style, "send", tokens.send, assetUrl);
  const sendImage = resolveThemeAssetUrl(tokens.send?.backgroundImage, assetUrl);
  if (sendImage) {
    style["--chat-send-button-height"] = "46px";
    style["--chat-send-button-width"] = "112px";
    controlArtwork.send = sendImage;
  }
}

export function resolveToolbarAndNameTokens(
  style: ChatStageStyle,
  tokens: ChatThemeTokens,
  assetUrl: (rel: string) => string,
) {
  const toolbar = tokens.toolbar;
  const dialog = tokens.dialog;
  const input = tokens.input;
  applyVisualBlock(style, "toolbar", toolbar, assetUrl, true);
  if (toolbar?.captions === true) {
    style["--chat-toolbar-captions"] = "on";
  }
  if (toolbar?.captionAlign === "end") {
    style["--chat-toolbar-caption-align"] = "end";
  }
  if (typeof toolbar?.captionSizePx === "number") {
    setPxVar(style, "--chat-toolbar-caption-size", toolbar.captionSizePx, 16, 11, 20);
  }
  setStyleVar(style, "--chat-toolbar-caption-glow", toolbar?.captionGlow);
  if (toolbar?.placement === "dialog-top") {
    style["--chat-dialog-toolbar-placement"] = "dialog-top";
    style["--chat-dialog-toolbar-layer-bottom"] =
      "calc(var(--chat-dialog-stack-bottom) + var(--chat-dialog-height) + 4px)";
    style["--chat-dialog-toolbar-layer-max-width"] = "calc(100vw - 32px)";
    style["--chat-dialog-toolbar-layer-padding"] = "26px 0 0";
    style["--chat-dialog-toolbar-layer-width"] = "min(var(--chat-ui-runtime-width), calc(100vw - 32px))";
    style["--chat-dialog-toolbar-reveal"] = toolbar.reveal === "hover" ? "hover" : "always";
    style["--chat-dialog-toolbar-hidden-y"] = "16px";
  } else if (toolbar?.placement === "input" || toolbar?.placement === "input-top") {
    style["--chat-dialog-toolbar-input-clearance"] = "36px";
    style["--chat-dialog-toolbar-placement"] = "input";
    style["--chat-dialog-toolbar-reveal"] = toolbar.reveal === "hover" ? "hover" : "always";
    if (toolbar.placement === "input-top") {
      style["--chat-dialog-toolbar-input-clearance"] = "12px";
      style["--chat-dialog-toolbar-layer-padding"] = "20px 0 0";
      style["--chat-dialog-toolbar-layer-width"] = "min(var(--chat-ui-runtime-width), calc(100vw - 32px))";
      style["--chat-dialog-toolbar-layer-max-width"] = "calc(100vw - 32px)";
      style["--chat-dialog-toolbar-hidden-y"] = "16px";
      if (input?.layout === "pill") {
        style["--chat-dialog-toolbar-input-clearance"] = "4px";
        style["--chat-dialog-toolbar-layer-width"] = "min(var(--chat-input-max-width), calc(100vw - 32px))";
      }
      if (typeof dialog?.nameInputGapVh === "number") {
        style["--chat-dialog-stack-bottom"] =
          "calc(var(--stage-control-stack-height) + var(--chat-dialog-name-input-gap) + clamp(34px, 4.2svh, 46px) - var(--chat-dialog-height) - var(--chat-name-line-offset) - var(--chat-dialog-offset-y))";
      }
    }
  }

  const name = tokens.name;
  applyVisualBlock(style, "name", name, assetUrl, true);
  if (name?.sheen === "none" || name?.background?.includes("gradient")) {
    style["--chat-name-sheen"] = "none";
  }
  if (isSafeCssValue(name?.color)) {
    style["--chat-name-theme-color"] = name.color.trim();
  }
  if (typeof name?.fontFamily === "string") {
    const fontFamily = quotedFontFamily(name.fontFamily);
    if (fontFamily) {
      style["--chat-name-theme-font-family"] = fontFamily;
    }
  }
  setPxVar(style, "--chat-name-theme-font-size", name?.textSizePx, 15, 12, 56);
  setIntegerVar(style, "--chat-name-theme-font-weight", name?.textWeight, 800, 300, 900);
  setPxVar(style, "--chat-name-overlap", name?.overlapPx, 1, 0, 48);
  setStyleVar(style, "--chat-name-text-shadow", name?.textShadow);
  if (name?.align === "center") {
    style["--chat-name-justify-content"] = "center";
    style["--chat-name-left"] = "50%";
    style["--chat-name-text-align"] = "center";
    style["--chat-name-transform"] = "translateX(-50%)";
  }
  if (name?.decoration === "none") {
    style["--chat-name-before-display"] = "none";
    style["--chat-name-before-content"] = "none";
    style["--chat-name-after-display"] = "none";
    style["--chat-name-after-content"] = "none";
  } else if (name?.decoration === "line-dots") {
    style["--chat-name-after-background"] =
      "radial-gradient(circle, currentColor 0 42%, transparent 45%) left 50% / 0.5em 0.5em no-repeat, linear-gradient(currentColor 0 0) right 50% / calc(100% - 0.66em) 2px no-repeat";
    style["--chat-name-after-content"] = '""';
    style["--chat-name-after-display"] = "block";
    style["--chat-name-after-height"] = "0.72em";
    style["--chat-name-after-margin"] = "0 0 0 0.46em";
    style["--chat-name-after-width"] = "3.2em";
    style["--chat-name-before-background"] =
      "linear-gradient(currentColor 0 0) left 50% / calc(100% - 0.66em) 2px no-repeat, radial-gradient(circle, currentColor 0 42%, transparent 45%) right 50% / 0.5em 0.5em no-repeat";
    style["--chat-name-before-content"] = '""';
    style["--chat-name-before-display"] = "block";
    style["--chat-name-before-height"] = "0.72em";
    style["--chat-name-before-margin"] = "0 0.46em 0 0";
    style["--chat-name-before-position"] = "static";
    style["--chat-name-before-width"] = "3.2em";
    style["--chat-name-border"] = "0 solid transparent";
    style["--chat-name-border-bottom"] = "0 solid transparent";
    style["--chat-name-decoration-color"] = "var(--chat-name-runtime-color, var(--chat-name-color))";
    style["--chat-name-sheen"] = "none";
  } else if (name?.decoration === "brackets") {
    // The marks sit on the name text itself, so a bleeding dock can still use the name's own ::after.
    style["--chat-name-brackets"] = "on";
    style["--chat-name-before-display"] = "none";
    style["--chat-name-before-content"] = "none";
    style["--chat-name-border"] = "0 solid transparent";
    style["--chat-name-border-bottom"] = "0 solid transparent";
    style["--chat-name-sheen"] = "none";
  } else if (name?.decoration === "arrow-fade") {
    style["--chat-name-after-background"] = "none";
    style["--chat-name-after-content"] = '""';
    style["--chat-name-after-display"] = "block";
    style["--chat-name-after-height"] = "1px";
    style["--chat-name-after-margin"] = "0";
    style["--chat-name-after-width"] = "2.8em";
    style["--chat-name-before-background"] = "none";
    style["--chat-name-before-content"] = '""';
    style["--chat-name-before-display"] = "block";
    style["--chat-name-before-height"] = "1px";
    style["--chat-name-before-margin"] = "0 0.2em 0 0";
    style["--chat-name-before-position"] = "static";
    style["--chat-name-before-width"] = "0.72em";
    style["--chat-name-border"] = "0 solid transparent";
    style["--chat-name-border-bottom"] = "0 solid transparent";
    style["--chat-name-clip-path"] = "polygon(0 50%, 18px 0, 100% 0, 100% 100%, 18px 100%)";
    style["--chat-name-sheen"] = "none";
  }
  if (name?.hideWhenStartOption === true) {
    style["--chat-name-hide-when-start-option"] = "true";
  }
}
