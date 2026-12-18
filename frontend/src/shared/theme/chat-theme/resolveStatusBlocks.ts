import { applyVisualBlock } from "./resolveBlocks";
import { clampNumber, isSafeCssValue } from "./sanitize";
import type { ChatStageStyle, ChatThemeTokens } from "./types";

/** Status kinds whose accent colour a theme may set (see StageStatusPills). */
export const STATUS_ACCENT_FIELDS = [
  ["accentColor", "--chat-status-accent"],
  ["voiceColor", "--chat-status-voice-accent"],
  ["mediaColor", "--chat-status-media-accent"],
  ["toolColor", "--chat-status-tool-accent"],
  ["systemColor", "--chat-status-system-accent"],
  ["errorColor", "--chat-status-error-accent"],
] as const;

function setSafe(style: ChatStageStyle, name: `--${string}`, value: unknown) {
  if (isSafeCssValue(value)) {
    style[name] = value.trim();
  }
}

/**
 * Top-right connection pill (`topTools`) and the status pills such as reply, voice/audio, media and
 * tool progress or notices (`status`). Unset fields keep the stage defaults.
 */
export function resolveStatusTokens(style: ChatStageStyle, tokens: ChatThemeTokens) {
  const topTools = tokens.topTools;
  if (topTools) {
    applyVisualBlock(style, "top-tools", topTools);
    setSafe(style, "--chat-top-tools-label-color", topTools.labelColor);
    setSafe(style, "--chat-top-tools-button-background", topTools.buttonBackground);
    setSafe(style, "--chat-top-tools-button-color", topTools.buttonColor);
    if (typeof topTools.backdropBlurPx === "number") {
      style["--chat-top-tools-backdrop-blur"] = `${clampNumber(topTools.backdropBlurPx, 22, 0, 32)}px`;
    }
  }
  const status = tokens.status;
  if (status) {
    applyVisualBlock(style, "status", status);
    for (const [field, variable] of STATUS_ACCENT_FIELDS) {
      setSafe(style, variable, status[field]);
    }
    if (typeof status.flow === "boolean") {
      style["--chat-status-flow-opacity"] = status.flow ? "1" : "0";
    }
    if (status.wording === "character" || status.wording === "plain") {
      style["--chat-status-wording"] = status.wording;
    }
    if (typeof status.textSizePx === "number") {
      style["--chat-status-font-size"] = `${clampNumber(status.textSizePx, 13, 11, 20)}px`;
    }
    if (status.ribbon === true) {
      style["--chat-status-ribbon"] = "on";
    }
    if (status.voiceMeter === true) {
      style["--chat-voice-meter"] = "on";
    }
  }
}
