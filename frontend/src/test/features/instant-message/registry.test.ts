import { describe, expect, it, vi } from "vitest";
import { Sparkles } from "lucide-react";

import * as screenshotHelper from "../../../features/instant-message/captureScreenshotFile";
import {
  buildImControllerRegistry,
  getImControllersBySlot,
  getRegisteredImControllers,
} from "../../../features/instant-message/registry";
import type { ImActionController, ImControllerContext } from "../../../features/instant-message/types";
import { translateMessage } from "../../../shared/i18n";

function createMockContext(overrides: Partial<ImControllerContext> = {}): ImControllerContext {
  const t = ((key: string, values?: Record<string, string | number>) =>
    translateMessage("en", key as never, values)) as ImControllerContext["t"];

  return {
    acceptIncomingCall: vi.fn().mockResolvedValue(undefined),
    activeThread: {
      characters: ["Nanami"],
      chatType: "dm",
      createdAt: 1000,
      id: "im-1",
      lastMessageAt: 1000,
      lastPreview: "Hi",
      playerCharacter: "Player",
      proactiveAllowCalls: true,
      proactiveEnabled: true,
      proactiveIntervalSec: 180,
      systemPrompt: "",
      templateId: "tpl-daily",
      templateName: "Daily Chat",
      title: "Nanami",
      topic: "",
      unreadCount: 0,
      updatedAt: 1000,
      voiceFrequency: "occasional",
    },
    asrRecording: false,
    asrTranscribing: false,
    callState: {
      caller: "",
      mode: "voice",
      reason: "",
      status: "idle",
    },
    closePopovers: vi.fn(),
    context: {
      hasCustomSystemPrompt: false,
      sharedMemoryAvailable: true,
      sharedMemoryStatus: "shared",
      templateId: "tpl-daily",
      templateName: "Daily Chat",
      templateScenario: "Relaxed weekend morning.",
      ttsConfigured: true,
      ttsProvider: "gpt_sovits",
    },
    hangUpCall: vi.fn().mockResolvedValue(undefined),
    hasSwitchableOutfits: true,
    messages: [
      {
        altMessage: "Hi there!",
        createdAt: 1000,
        detailType: "private",
        id: "m1",
        message: [{ type: "text", data: { text: "Hi there!" } }],
        role: "assistant",
        sender: "Nanami",
        seq: 1,
        threadId: "im-1",
        userId: "Nanami",
      },
    ],
    openHistory: vi.fn(),
    openPopover: null,
    openTemplateStudio: vi.fn(),
    openThreadSettings: vi.fn(),
    pickAttachments: vi.fn(),
    rerollLastTurn: vi.fn().mockResolvedValue(undefined),
    screenShareStarting: false,
    screenShareStream: null,
    screenSharing: false,
    sending: false,
    showToast: vi.fn(),
    startCall: vi.fn().mockResolvedValue(undefined),
    t,
    togglePopover: vi.fn(),
    toggleScreenShare: vi.fn(),
    toggleVoiceInput: vi.fn().mockResolvedValue(undefined),
    uploadFiles: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe("instant-message controller registry", () => {
  it("auto-registers all 14 controllers in deterministic slot order", () => {
    expect(getRegisteredImControllers()).toHaveLength(14);
    expect(getImControllersBySlot("header").map((c) => c.id)).toEqual([
      "header-voice-call",
      "header-video-call",
      "header-screen-share",
      "header-open-stage",
      "header-conversation-settings",
      "header-more",
    ]);
    expect(getImControllersBySlot("composer-left").map((c) => c.id)).toEqual([
      "composer-emoji",
      "composer-screenshot",
      "composer-file",
      "composer-image",
      "composer-reroll",
      "composer-outfit",
      "composer-voice-input",
    ]);
    expect(getImControllersBySlot("composer-right").map((c) => c.id)).toEqual(["composer-history"]);
  });

  it("rejects duplicate ids and invalid controller modules", () => {
    const sample: ImActionController = {
      execute: vi.fn(),
      icon: Sparkles,
      id: "dup-id",
      labelKey: "im.action.more",
      order: 1,
      slot: "header",
    };
    expect(() =>
      buildImControllerRegistry({
        "./a.ts": { default: sample },
        "./b.ts": { default: { ...sample } },
      }),
    ).toThrow(/Duplicate/);

    expect(() =>
      buildImControllerRegistry({
        "./bad.ts": { default: { id: "" } as ImActionController },
      }),
    ).toThrow(/Invalid/);

    const sorted = buildImControllerRegistry({
      "./empty.ts": {},
      "./b.ts": { default: { ...sample, id: "b-id", order: 10 } },
      "./a.ts": { default: { ...sample, id: "a-id", order: 10 } },
      "./first.ts": { default: { ...sample, id: "first-id", order: 1 } },
    });
    expect(sorted.map((c) => c.id)).toEqual(["first-id", "a-id", "b-id"]);
  });

  it("evaluates enabled/disabled states and executes actions across all decoupled controllers", async () => {
    const activeCtx = createMockContext();
    const emptyCtx = createMockContext({
      activeThread: null,
      messages: [],
    });

    for (const controller of getRegisteredImControllers()) {
      expect(controller.getState?.(emptyCtx).disabled).toBe(true);
      if (controller.id !== "composer-screenshot") {
        await controller.execute(activeCtx);
      }
    }

    expect(activeCtx.startCall).toHaveBeenCalledWith("voice");
    expect(activeCtx.startCall).toHaveBeenCalledWith("video");
    expect(activeCtx.toggleScreenShare).toHaveBeenCalledTimes(1);
    expect(activeCtx.openTemplateStudio).toHaveBeenCalledTimes(1);
    expect(activeCtx.openThreadSettings).toHaveBeenCalledTimes(1);
    expect(activeCtx.togglePopover).toHaveBeenCalledWith("more");
    expect(activeCtx.togglePopover).toHaveBeenCalledWith("emoji");
    expect(activeCtx.togglePopover).toHaveBeenCalledWith("outfit");
    expect(activeCtx.pickAttachments).toHaveBeenCalledWith("file");
    expect(activeCtx.pickAttachments).toHaveBeenCalledWith("image");
    expect(activeCtx.rerollLastTurn).toHaveBeenCalledTimes(1);
    expect(activeCtx.toggleVoiceInput).toHaveBeenCalledTimes(1);
    expect(activeCtx.openHistory).toHaveBeenCalledTimes(1);

    const reroll = getImControllersBySlot("composer-left").find((c) => c.id === "composer-reroll")!;
    expect(reroll.getState?.(createMockContext({ messages: [] })).disabled).toBe(true);
    expect(
      reroll.getState?.(
        createMockContext({
          messages: [
            {
              altMessage: "Goodnight",
              createdAt: 1000,
              detailType: "private",
              id: "u1",
              message: [{ type: "text", data: { text: "Goodnight" } }],
              role: "user",
              sender: "Player",
              seq: 1,
              threadId: "im-1",
              userId: "Player",
            },
          ],
        }),
      ).disabled,
    ).toBe(false);
  });

  it("dispatches call accept and hangup from header controllers based on call state", async () => {
    const voiceHeader = getImControllersBySlot("header").find((c) => c.id === "header-voice-call")!;
    const videoHeader = getImControllersBySlot("header").find((c) => c.id === "header-video-call")!;

    const ringingCtx = createMockContext({
      callState: { caller: "Nanami", mode: "voice", reason: "Call", startedAtMs: 100, status: "ringing" },
    });
    expect(voiceHeader.getState?.(ringingCtx).active).toBe(true);
    await voiceHeader.execute(ringingCtx);
    expect(ringingCtx.acceptIncomingCall).toHaveBeenCalledTimes(1);

    const activeVideoCtx = createMockContext({
      callState: { answeredAtMs: 200, caller: "Nanami", mode: "video", reason: "", startedAtMs: 100, status: "active" },
    });
    expect(videoHeader.getState?.(activeVideoCtx).active).toBe(true);
    await videoHeader.execute(activeVideoCtx);
    expect(activeVideoCtx.hangUpCall).toHaveBeenCalledWith("ended");
  });

  it("handles screenshot capture success, cancellation, unsupported, and failure states", async () => {
    const screenshot = getImControllersBySlot("composer-left").find((c) => c.id === "composer-screenshot")!;
    const ctx = createMockContext();
    const fakeFile = new File(["png"], "shot.png", { type: "image/png" });

    const spy = vi.spyOn(screenshotHelper, "captureScreenshotFile");
    spy.mockResolvedValueOnce(fakeFile);
    await screenshot.execute(ctx);
    expect(ctx.uploadFiles).toHaveBeenCalledWith([fakeFile]);

    spy.mockRejectedValueOnce(new screenshotHelper.ScreenshotCaptureError("cancelled"));
    await screenshot.execute(ctx);
    expect(ctx.showToast).not.toHaveBeenCalled();

    spy.mockRejectedValueOnce(new screenshotHelper.ScreenshotCaptureError("unsupported"));
    await screenshot.execute(ctx);
    expect(ctx.showToast).toHaveBeenCalledWith({
      kind: "error",
      title: "Screen capture is not supported in this environment.",
    });

    spy.mockRejectedValueOnce(new screenshotHelper.ScreenshotCaptureError("failed"));
    await screenshot.execute(ctx);
    expect(ctx.showToast).toHaveBeenCalledWith({
      kind: "error",
      title: "Failed to capture screenshot. Please try again.",
    });

    spy.mockRejectedValueOnce(new Error("boom"));
    await screenshot.execute(ctx);
    expect(ctx.showToast).toHaveBeenCalledWith({
      kind: "error",
      message: "boom",
      title: "Failed to capture screenshot. Please try again.",
    });
    spy.mockRestore();
  });
});
