/// <reference types="vitest/jsdom" />

import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as modelAssetsRepo from "../../../entities/model-assets/repository";
import * as perceptionRepo from "../../../entities/perception/repository";
import { VideoCallOverlay } from "../../../features/chat-stage/components/VideoCallOverlay";
import { useVideoCallCapture } from "../../../features/chat-stage/hooks/useVideoCallCapture";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";

vi.mock("../../../shared/plugin/PluginSlot", () => ({
  PluginSlot: () => null,
}));

function makeFakeStream(label = "front") {
  const stop = vi.fn();
  const track = {
    enabled: true,
    label,
    onended: null as null | (() => void),
    readyState: "live",
    stop,
  };
  return {
    stop,
    stream: {
      getAudioTracks: () => [],
      getTracks: () => [track],
      getVideoTracks: () => [track],
    } as unknown as MediaStream,
    track,
  };
}

describe("Video call capture and overlay controls", () => {
  let canvasCtxSpy: { mockRestore: () => void };
  let toDataUrlSpy: { mockRestore: () => void };
  let videoPauseSpy: { mockRestore: () => void };
  let videoPlaySpy: { mockRestore: () => void };
  let origMediaDevices: MediaDevices | undefined;

  beforeEach(() => {
    origMediaDevices = navigator.mediaDevices;
    vi.spyOn(modelAssetsRepo, "downloadModelAsset").mockResolvedValue({ cached: true } as never);
    canvasCtxSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => {
      return {
        drawImage: vi.fn(),
        getImageData: () => ({ data: new Uint8ClampedArray(64 * 36 * 4).fill(120) }),
      } as unknown as CanvasRenderingContext2D;
    });
    toDataUrlSpy = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,QUJD");
    videoPauseSpy = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    videoPlaySpy = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    Object.defineProperty(HTMLVideoElement.prototype, "readyState", { configurable: true, get: () => 4 });
    Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { configurable: true, get: () => 640 });
    Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", { configurable: true, get: () => 480 });
  });

  afterEach(() => {
    canvasCtxSpy.mockRestore();
    toDataUrlSpy.mockRestore();
    videoPauseSpy.mockRestore();
    videoPlaySpy.mockRestore();
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: origMediaDevices });
    window.localStorage.removeItem("shinsekai-chat-stage-runtime-config");
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("acquires camera, stops tracks before flipping on Android, toggles camera, and tears down cleanly", async () => {
    vi.useFakeTimers();
    const front = makeFakeStream("front");
    const back = makeFakeStream("back");
    const callOrder: string[] = [];
    front.stop.mockImplementation(() => {
      callOrder.push("stop-front");
    });

    const getUserMedia = vi.fn().mockImplementation(async (constraints: MediaStreamConstraints) => {
      const video = constraints.video as MediaTrackConstraints;
      const facing = video?.facingMode as { exact?: string; ideal?: string } | undefined;
      if (facing?.exact === "environment" || facing?.ideal === "environment") {
        callOrder.push("acquire-back");
        return back.stream;
      }
      callOrder.push("acquire-front");
      return front.stream;
    });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });

    const ingestSpy = vi.spyOn(perceptionRepo, "ingestPerception").mockResolvedValue({ accepted: true, ok: true });

    const { result } = renderHook(() => useVideoCallCapture({ captureIntervalSec: 0.5 }));

    await act(async () => {
      await result.current.startCall();
    });

    expect(result.current.active).toBe(true);
    expect(result.current.facingMode).toBe("user");
    expect(ingestSpy).toHaveBeenCalledWith(expect.objectContaining({ source: "video_call", videoCallActive: true }));

    const flippedCallsBefore = ingestSpy.mock.calls.length;
    await act(async () => {
      await result.current.flipCamera();
      await Promise.resolve();
    });
    expect(result.current.facingMode).toBe("environment");
    expect(callOrder.indexOf("stop-front")).toBeGreaterThan(-1);
    expect(callOrder.indexOf("stop-front")).toBeLessThan(callOrder.indexOf("acquire-back"));
    expect(ingestSpy.mock.calls.length).toBeGreaterThan(flippedCallsBefore);

    act(() => {
      result.current.toggleCamera();
    });
    expect(result.current.cameraEnabled).toBe(false);
    expect(back.track.enabled).toBe(false);

    const callsWhilePaused = ingestSpy.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(ingestSpy.mock.calls.length).toBe(callsWhilePaused);

    await act(async () => {
      result.current.stopCall();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.active).toBe(false);
    expect(back.stop).toHaveBeenCalled();
    expect(ingestSpy).toHaveBeenCalledWith(expect.objectContaining({ source: "video_call", videoCallActive: false }));
    vi.useRealTimers();
  });

  it("maps camera permission errors and unsupported environments", async () => {
    const onError = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: undefined });
    const { result } = renderHook(() => useVideoCallCapture({ onError }));

    await act(async () => {
      await result.current.startCall();
    });
    expect(onError).toHaveBeenLastCalledWith("chat.videoCall.errorUnsupported");

    const permDenied = new DOMException("Permission denied", "NotAllowedError");
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockRejectedValue(permDenied) },
    });
    await act(async () => {
      await result.current.startCall();
    });
    expect(onError).toHaveBeenLastCalledWith("chat.videoCall.errorPermissionDenied");
  });

  it("renders WeChat-style VideoCallOverlay controls, mirror state, timer, and compact chat toggle", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const onHangUp = vi.fn();
    const onFlipCamera = vi.fn();
    const onToggleCamera = vi.fn();
    const onToggleChatExpanded = vi.fn();
    const onToggleMic = vi.fn();

    const { rerender } = render(
      <I18nProvider language="zh_CN">
        <VideoCallOverlay
          active
          bindPreviewVideo={vi.fn()}
          callStartedAt={5_000}
          cameraEnabled
          characterName="Nanami"
          chatExpanded={false}
          facingMode="user"
          liveSubtitleSpeaker="Nanami"
          liveSubtitleText="你在比耶吗？"
          micEnabled={false}
          onFlipCamera={onFlipCamera}
          onHangUp={onHangUp}
          onToggleCamera={onToggleCamera}
          onToggleChatExpanded={onToggleChatExpanded}
          onToggleMic={onToggleMic}
          starting={false}
          switchingCamera={false}
        />
      </I18nProvider>,
    );

    expect(screen.getByText("00:05")).toBeInTheDocument();
    expect(screen.getByText("你在比耶吗？")).toBeInTheDocument();
    expect(screen.getByLabelText("我的摄像头画面")).toHaveAttribute("data-mirrored", "true");

    fireEvent.click(screen.getByRole("button", { name: "转换镜头" }));
    fireEvent.click(screen.getByRole("button", { name: "挂断" }));
    fireEvent.click(screen.getAllByRole("button", { name: "文字消息" })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "麦克风已关" }));
    expect(screen.getByRole("button", { name: "关摄像头" })).toBeInTheDocument();
    expect(onFlipCamera).toHaveBeenCalledTimes(1);
    expect(onHangUp).toHaveBeenCalledTimes(1);
    expect(onToggleChatExpanded).toHaveBeenCalledTimes(1);
    expect(onToggleMic).toHaveBeenCalledTimes(1);

    rerender(
      <I18nProvider language="zh_CN">
        <VideoCallOverlay
          active
          bindPreviewVideo={vi.fn()}
          callStartedAt={5_000}
          cameraEnabled={false}
          characterName="Nanami"
          chatExpanded={false}
          facingMode="environment"
          micEnabled
          onFlipCamera={onFlipCamera}
          onHangUp={onHangUp}
          onToggleCamera={onToggleCamera}
          onToggleChatExpanded={onToggleChatExpanded}
          onToggleMic={onToggleMic}
          starting={false}
          switchingCamera={false}
        />
      </I18nProvider>,
    );
    expect(screen.getByText("摄像头已关闭")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "开摄像头" })).toBeInTheDocument();

    rerender(
      <I18nProvider language="zh_CN">
        <VideoCallOverlay
          active
          bindPreviewVideo={vi.fn()}
          callStartedAt={5_000}
          cameraEnabled={false}
          characterName="Nanami"
          chatExpanded
          facingMode="environment"
          micEnabled
          onFlipCamera={onFlipCamera}
          onHangUp={onHangUp}
          onToggleCamera={onToggleCamera}
          onToggleChatExpanded={onToggleChatExpanded}
          onToggleMic={onToggleMic}
          starting={false}
          switchingCamera={false}
        />
      </I18nProvider>,
    );
    expect(screen.getByRole("button", { name: "回到画面" })).toBeInTheDocument();
  });
});
