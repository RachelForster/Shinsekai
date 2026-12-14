import { describe, expect, it } from "vitest";

import { resolveChatTheme } from "../../../shared/theme/chat-theme/resolveChatTheme";
import type { ChatThemeManifest } from "../../../shared/theme/chat-theme/types";

function manifest(tokens: ChatThemeManifest["tokens"]): ChatThemeManifest {
  return { schema: 1, id: "status-theme", name: { en: "Status" }, tokens };
}

describe("status theme tokens", () => {
  it("maps the connection pill and status pills to stage variables", () => {
    const { style } = resolveChatTheme(
      manifest({
        topTools: {
          background: "rgba(16, 20, 56, 0.9)",
          borderColor: "#8ea4ff",
          borderRadius: "12px",
          color: "#ffffff",
          labelColor: "#c4d0ff",
          buttonBackground: "rgba(255, 255, 255, 0.1)",
          buttonColor: "#f4f7ff",
          backdropBlurPx: 99,
        },
        status: {
          background: "#101438",
          color: "#f4f7ff",
          accentColor: "#7b8cff",
          voiceColor: "#f48fb1",
          errorColor: "#ff5c7a",
          textSizePx: 4,
        },
      }),
      (rel) => rel,
    );
    expect(style["--chat-top-tools-background"]).toBe("rgba(16, 20, 56, 0.9)");
    expect(style["--chat-top-tools-border-color"]).toBe("#8ea4ff");
    expect(style["--chat-top-tools-border-radius"]).toBe("12px");
    expect(style["--chat-top-tools-color"]).toBe("#ffffff");
    expect(style["--chat-top-tools-label-color"]).toBe("#c4d0ff");
    expect(style["--chat-top-tools-button-background"]).toBe("rgba(255, 255, 255, 0.1)");
    expect(style["--chat-top-tools-button-color"]).toBe("#f4f7ff");
    expect(style["--chat-top-tools-backdrop-blur"]).toBe("32px");
    expect(style["--chat-status-background"]).toBe("#101438");
    expect(style["--chat-status-color"]).toBe("#f4f7ff");
    expect(style["--chat-status-accent"]).toBe("#7b8cff");
    expect(style["--chat-status-voice-accent"]).toBe("#f48fb1");
    expect(style["--chat-status-error-accent"]).toBe("#ff5c7a");
    expect(style["--chat-status-font-size"]).toBe("11px");
  });

  it("ignores unsafe values and leaves unset fields to the stage defaults", () => {
    const { style } = resolveChatTheme(
      manifest({ topTools: { labelColor: "red; top: 0" }, status: { voiceColor: "url(x)" } }),
      (rel) => rel,
    );
    expect(style["--chat-top-tools-label-color"]).toBeUndefined();
    expect(style["--chat-status-voice-accent"]).toBeUndefined();
    expect(style["--chat-status-accent"]).toBeUndefined();
  });
});
