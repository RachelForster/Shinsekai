import { describe, expect, it } from "vitest";

import {
  CHAT_WINDOW_TOPBAR_SLOT,
  resolveChatWindowTopBarVisibility,
} from "../../../features/chat-stage/components/ChatWindowTopBarSlot";

describe("resolveChatWindowTopBarVisibility", () => {
  it("hides the window top bar outside standalone desktop mode or during mini-avatar mode", () => {
    expect(
      resolveChatWindowTopBarVisibility({
        behaviorPolicy: "show",
        hostOverride: "show",
        miniAvatarActive: false,
        standaloneDesktopWindow: false,
        transparentBackground: false,
      }),
    ).toEqual({
      effectivePolicy: "hide",
      source: "unavailable",
      visible: false,
    });

    expect(
      resolveChatWindowTopBarVisibility({
        behaviorPolicy: "show",
        hostOverride: "show",
        miniAvatarActive: true,
        standaloneDesktopWindow: true,
        transparentBackground: false,
      }),
    ).toEqual({
      effectivePolicy: "hide",
      source: "unavailable",
      visible: false,
    });
  });

  it("defaults visibility from whether a non-transparent background is selected", () => {
    expect(CHAT_WINDOW_TOPBAR_SLOT).toBe("chat-window-topbar");

    expect(
      resolveChatWindowTopBarVisibility({
        miniAvatarActive: false,
        standaloneDesktopWindow: true,
        transparentBackground: false,
      }),
    ).toEqual({
      effectivePolicy: "auto",
      source: "background-default",
      visible: true,
    });

    expect(
      resolveChatWindowTopBarVisibility({
        miniAvatarActive: false,
        standaloneDesktopWindow: true,
        transparentBackground: true,
      }),
    ).toEqual({
      effectivePolicy: "auto",
      source: "background-default",
      visible: false,
    });
  });

  it("follows SessionBehavior stagePolicy.windowTopbar when no host override is active", () => {
    expect(
      resolveChatWindowTopBarVisibility({
        behaviorPolicy: "hide",
        miniAvatarActive: false,
        standaloneDesktopWindow: true,
        transparentBackground: false,
      }),
    ).toEqual({
      effectivePolicy: "hide",
      source: "behavior",
      visible: false,
    });

    expect(
      resolveChatWindowTopBarVisibility({
        behaviorPolicy: "show",
        miniAvatarActive: false,
        standaloneDesktopWindow: true,
        transparentBackground: true,
      }),
    ).toEqual({
      effectivePolicy: "show",
      source: "behavior",
      visible: true,
    });

    expect(
      resolveChatWindowTopBarVisibility({
        behaviorPolicy: "auto",
        miniAvatarActive: false,
        standaloneDesktopWindow: true,
        transparentBackground: true,
      }),
    ).toEqual({
      effectivePolicy: "auto",
      source: "background-default",
      visible: false,
    });
  });

  it("prefers hostOverride over SessionBehavior policy", () => {
    expect(
      resolveChatWindowTopBarVisibility({
        behaviorPolicy: "show",
        hostOverride: "hide",
        miniAvatarActive: false,
        standaloneDesktopWindow: true,
        transparentBackground: false,
      }),
    ).toEqual({
      effectivePolicy: "hide",
      source: "host",
      visible: false,
    });

    expect(
      resolveChatWindowTopBarVisibility({
        behaviorPolicy: "hide",
        hostOverride: "show",
        miniAvatarActive: false,
        standaloneDesktopWindow: true,
        transparentBackground: true,
      }),
    ).toEqual({
      effectivePolicy: "show",
      source: "host",
      visible: true,
    });
  });
});
