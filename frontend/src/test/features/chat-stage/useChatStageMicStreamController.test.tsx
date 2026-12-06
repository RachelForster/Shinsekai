import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MicStreamCapture } from "../../../features/chat-stage/audio/micStreamCapture";
import {
  useChatStageMicStreamController,
  type UseChatStageMicStreamControllerOptions,
} from "../../../features/chat-stage/controllers/useChatStageMicStreamController";
import { emptyChatState } from "../../../features/chat-stage/state/initialState";
import type { ChatStageState } from "../../../features/chat-stage/state/types";
import { currentChatRendererId } from "../../../shared/platform/chatRenderer";
import * as runtimeTarget from "../../../shared/platform/runtimeTarget";

function makeState(overrides: Partial<ChatStageState> = {}): ChatStageState {
  return {
    ...emptyChatState,
    transportMode: "websocket",
    transportState: "connected",
    ...overrides,
  };
}

function makeCaptureStub() {
  const capture: MicStreamCapture = {
    flush: vi.fn(),
    setMuted: vi.fn(),
    stop: vi.fn(),
  };
  return capture;
}

describe("useChatStageMicStreamController", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function stubSupportedMicEnvironment() {
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("AudioContext", vi.fn());
    vi.stubGlobal("navigator", {
      mediaDevices: { getUserMedia: vi.fn() },
    });
  }

  it("streams client audio for continuous ASR, reacts to asrRunning, and pauses with rendererId", async () => {
    stubSupportedMicEnvironment();
    vi.spyOn(runtimeTarget, "isRemotePcActive").mockReturnValue(false);

    const capture = makeCaptureStub();
    let capturedOnChunk: ((buf: ArrayBuffer) => void) | undefined;
    const createCapture = vi.fn(
      async (options: Parameters<NonNullable<UseChatStageMicStreamControllerOptions["createCapture"]>>[0]) => {
        capturedOnChunk = options.onChunk;
        return capture;
      },
    );
    const baseSendCommand = vi.fn(async () => undefined);
    const sendAudioChunk = vi.fn(() => true);
    const showToast = vi.fn();

    const { rerender, result } = renderHook(
      ({ state }: { state: ChatStageState }) =>
        useChatStageMicStreamController({
          baseSendCommand,
          createCapture,
          remoteMobileAccess: false,
          sendAudioChunk,
          showToast,
          state,
          t: (key) => key,
        }),
      { initialProps: { state: makeState() } },
    );

    await act(async () => {
      await result.current.sendCommand({ type: "resume-asr" });
    });

    const rendererId = currentChatRendererId();
    expect(createCapture).toHaveBeenCalledWith(expect.objectContaining({ initialMuted: true }));
    expect(baseSendCommand).toHaveBeenCalledWith({
      payload: { audioSource: "client", rendererId },
      type: "resume-asr",
    });

    const pcm = new ArrayBuffer(3200);
    capturedOnChunk?.(pcm);
    expect(sendAudioChunk).toHaveBeenCalledWith(pcm);

    rerender({
      state: makeState({
        asrAudioSource: "client",
        asrEnabled: true,
        asrOwnerRendererId: rendererId,
        asrRunning: true,
      }),
    });
    expect(capture.setMuted).toHaveBeenLastCalledWith(false);

    rerender({
      state: makeState({
        asrAudioSource: "client",
        asrEnabled: true,
        asrOwnerRendererId: rendererId,
        asrRunning: false,
      }),
    });
    expect(capture.setMuted).toHaveBeenLastCalledWith(true);

    await act(async () => {
      await result.current.sendCommand({ type: "pause-asr" });
    });
    expect(capture.stop).toHaveBeenCalledOnce();
    expect(baseSendCommand).toHaveBeenLastCalledWith({
      payload: { rendererId },
      type: "pause-asr",
    });
  });

  it("handles hold-to-talk start, ordered flush/stop/delay on finish, and cancel", async () => {
    stubSupportedMicEnvironment();
    vi.spyOn(runtimeTarget, "isRemotePcActive").mockReturnValue(false);

    const events: string[] = [];
    const capture: MicStreamCapture = {
      flush: vi.fn(() => events.push("flush")),
      setMuted: vi.fn(),
      stop: vi.fn(() => events.push("stop")),
    };
    const createCapture = vi.fn(async () => capture);
    const baseSendCommand = vi.fn(async (cmd) => {
      events.push(`cmd:${cmd.type}`);
    });

    const { result } = renderHook(() =>
      useChatStageMicStreamController({
        baseSendCommand,
        createCapture,
        holdFlushDelayMs: 5,
        remoteMobileAccess: false,
        sendAudioChunk: () => true,
        showToast: vi.fn(),
        state: makeState(),
        t: (key) => key,
      }),
    );

    await act(async () => {
      await result.current.sendCommand({ type: "begin-asr-hold" });
    });
    expect(createCapture).toHaveBeenCalledWith(expect.objectContaining({ initialMuted: false }));

    await act(async () => {
      await result.current.sendCommand({ type: "finish-asr-hold" });
    });
    expect(events).toEqual(["cmd:begin-asr-hold", "flush", "stop", "cmd:finish-asr-hold"]);

    // Releasing hold before pending getUserMedia resolves cancels cleanly without calling begin-asr-hold
    baseSendCommand.mockClear();
    let resolvePending!: (cap: MicStreamCapture) => void;
    const delayedCapture = makeCaptureStub();
    createCapture.mockImplementationOnce(
      () =>
        new Promise<MicStreamCapture>((resolve) => {
          resolvePending = resolve;
        }),
    );

    const startPromise = result.current.sendCommand({ type: "begin-asr-hold" });
    await act(async () => {
      await result.current.sendCommand({ type: "cancel-asr-hold" });
      resolvePending(delayedCapture);
      await startPromise;
    });
    expect(delayedCapture.stop).toHaveBeenCalledOnce();
    expect(baseSendCommand).toHaveBeenCalledTimes(1);
    expect(baseSendCommand).toHaveBeenCalledWith({ type: "cancel-asr-hold" });
  });

  it("refuses remote clients without falling back to PC microphone when prerequisites fail", async () => {
    vi.spyOn(runtimeTarget, "isRemotePcActive").mockReturnValue(false);
    const baseSendCommand = vi.fn(async () => undefined);
    const showToast = vi.fn();

    // Non-HTTPS mobile browser
    vi.stubGlobal("isSecureContext", false);
    const { result, rerender } = renderHook(
      ({ state }: { state: ChatStageState }) =>
        useChatStageMicStreamController({
          baseSendCommand,
          createCapture: vi.fn(),
          remoteMobileAccess: true,
          sendAudioChunk: () => true,
          showToast,
          state,
          t: (key) => key,
        }),
      { initialProps: { state: makeState() } },
    );

    await act(async () => {
      await result.current.sendCommand({ type: "resume-asr" });
    });
    expect(baseSendCommand).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenLastCalledWith(expect.objectContaining({ message: "chat.input.micRequiresHttps" }));

    // Unsupported browser on remote PC mode
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("navigator", {});
    await act(async () => {
      await result.current.sendCommand({ type: "begin-asr-hold" });
    });
    expect(showToast).toHaveBeenLastCalledWith(expect.objectContaining({ message: "chat.input.micUnsupported" }));

    // Polling / disconnected WS on remote client
    stubSupportedMicEnvironment();
    rerender({ state: makeState({ transportMode: "snapshot", transportState: "polling" }) });
    await act(async () => {
      await result.current.sendCommand({ type: "resume-asr" });
    });
    expect(showToast).toHaveBeenLastCalledWith(expect.objectContaining({ message: "chat.input.micRequiresRealtime" }));
    expect(baseSendCommand).not.toHaveBeenCalled();

    // Permission denied
    rerender({ state: makeState({ transportMode: "websocket", transportState: "connected" }) });
    const deniedError = new DOMException("Denied", "NotAllowedError");
    const { result: deniedResult } = renderHook(() =>
      useChatStageMicStreamController({
        baseSendCommand,
        createCapture: vi.fn(async () => {
          throw deniedError;
        }),
        remoteMobileAccess: true,
        sendAudioChunk: () => true,
        showToast,
        state: makeState(),
        t: (key) => key,
      }),
    );
    await act(async () => {
      await deniedResult.current.sendCommand({ type: "resume-asr" });
    });
    expect(showToast).toHaveBeenLastCalledWith(expect.objectContaining({ message: "chat.input.micDenied" }));
    expect(baseSendCommand).not.toHaveBeenCalled();
  });

  it("falls back to local PC microphone on desktop when browser audio or WS is unavailable, but tears down on owner change", async () => {
    vi.spyOn(runtimeTarget, "isRemotePcActive").mockReturnValue(false);
    vi.stubGlobal("navigator", {});
    const baseSendCommand = vi.fn(async () => undefined);
    const showToast = vi.fn();

    const { result: localResult } = renderHook(() =>
      useChatStageMicStreamController({
        baseSendCommand,
        remoteMobileAccess: false,
        showToast,
        state: makeState({ transportMode: "snapshot", transportState: "polling" }),
        t: (key) => key,
      }),
    );

    await act(async () => {
      await localResult.current.sendCommand({ type: "resume-asr" });
      await localResult.current.sendCommand({ type: "pause-asr" });
    });
    expect(baseSendCommand).toHaveBeenNthCalledWith(1, { type: "resume-asr" });
    expect(baseSendCommand).toHaveBeenNthCalledWith(2, { type: "pause-asr" });
    expect(showToast).not.toHaveBeenCalled();

    // Owner change tears down active capture
    stubSupportedMicEnvironment();
    const capture = makeCaptureStub();
    const { result: ownerResult, rerender } = renderHook(
      ({ state }: { state: ChatStageState }) =>
        useChatStageMicStreamController({
          baseSendCommand,
          createCapture: vi.fn(async () => capture),
          remoteMobileAccess: false,
          showToast,
          state,
          t: (key) => key,
        }),
      { initialProps: { state: makeState() } },
    );

    await act(async () => {
      await ownerResult.current.sendCommand({ type: "resume-asr" });
    });
    rerender({
      state: makeState({
        asrAudioSource: "client",
        asrEnabled: true,
        asrOwnerRendererId: "other-renderer",
        asrRunning: true,
      }),
    });
    expect(capture.stop).toHaveBeenCalledOnce();
  });
});
