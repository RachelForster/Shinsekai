/// <reference types="vitest/jsdom" />

import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as modelAssetsRepo from "../../../entities/model-assets/repository";
import * as perceptionRepo from "../../../entities/perception/repository";
import { API_SETTINGS_SECTIONS } from "../../../features/api-settings/apiSections";
import { PerceptionSettingsSection } from "../../../features/api-settings/PerceptionSettingsSection";
import { ChatStagePage } from "../../../features/chat-stage/ChatStagePage";
import { VideoCallOverlay } from "../../../features/chat-stage/components/VideoCallOverlay";
import { useVideoCallCapture } from "../../../features/chat-stage/hooks/useVideoCallCapture";
import * as chatRepo from "../../../entities/chat/repository";
import * as configRepo from "../../../entities/config/repository";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { sampleChatSnapshot, sampleConfig } from "../../../shared/platform/sampleData";
import * as runtimeTarget from "../../../shared/platform/runtimeTarget";
import type { ChatSnapshot } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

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

function makeChatSnapshot(overrides: Partial<ChatSnapshot> = {}): ChatSnapshot {
  return {
    ...sampleChatSnapshot,
    dialogText: "很高兴见到你！",
    ...overrides,
  };
}

describe("Video call capture, overlay, mobile settings, and ChatStagePage integration", () => {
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
    expect(screen.getByText("摄像头已关闭")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "回到画面" })).toBeInTheDocument();
  });

  it("hides desktop-only controls in PerceptionSettingsSection on mobile while keeping #api-perception visible", async () => {
    vi.spyOn(runtimeTarget, "getRuntimeTarget").mockReturnValue("mobile");
    vi.spyOn(runtimeTarget, "isStandaloneRuntimeActive").mockReturnValue(false);
    vi.spyOn(runtimeTarget, "isDesktopOnlyFeaturesHidden").mockReturnValue(true);

    const perceptionSection = API_SETTINGS_SECTIONS.find((s) => s.id === "api-perception");
    expect(perceptionSection?.isVisible?.({} as never)).toBe(true);

    vi.spyOn(perceptionRepo, "getPerceptionStatus").mockResolvedValue({
      chatSessionActive: false,
      config: {
        baseUrl: "https://api.example.com/v1",
        diffThreshold: 0.05,
        enabled: false,
        frameMaxSide: 512,
        intervalSec: 2,
        model: "qwen-vl",
        proactiveCooldownSec: 25,
        proactiveEnabled: true,
        reflexCooldownSec: 15,
        reflexEnabled: true,
        salienceThreshold: 0.78,
      },
      ingestUrl: "http://127.0.0.1:8787/api/perception/ingest",
      localServer: {
        baseUrl: "http://127.0.0.1:8091/v1",
        detectedPythonPath: "",
        error: "",
        localServerSupported: false,
        logs: [],
        managed: false,
        model: "Qwen/Qwen3-VL-2B-Instruct",
        pid: null,
        pythonPath: "",
        running: false,
        starting: false,
        state: "unsupported",
      },
      localServerSupported: false,
      runtime: null,
      setup: {
        downloadable: false,
        localServerSupported: false,
        modelCached: false,
        status: "remote_only",
      },
    });

    const cfg = sampleConfig.api_config;
    render(
      <I18nProvider language="zh_CN">
        <ToastProvider>
          <PerceptionSettingsSection draft={cfg} id="api-perception" onChange={vi.fn()} />
        </ToastProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(screen.getByText("远程接口模式（移动端仅使用云端/PC 视觉服务）")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "启动本地服务" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "使用 Q4 GGUF" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "本地 OCR" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "测试连接" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "测试视觉" })).toBeInTheDocument();
  });

  it("shows Video Call without Screen Share on mobile ChatStagePage and handles remote_only preflight", async () => {
    vi.spyOn(runtimeTarget, "getRuntimeTarget").mockReturnValue("mobile");
    vi.spyOn(runtimeTarget, "isStandaloneRuntimeActive").mockReturnValue(false);
    vi.spyOn(runtimeTarget, "isDesktopOnlyFeaturesHidden").mockReturnValue(true);

    const chatSnap = makeChatSnapshot();
    vi.spyOn(chatRepo, "getChatSnapshot").mockResolvedValue(chatSnap);
    vi.spyOn(chatRepo, "getChatHistory").mockResolvedValue(chatSnap.historyEntries ?? []);
    vi.spyOn(chatRepo, "getChatHistoryVoice").mockResolvedValue([]);
    vi.spyOn(chatRepo, "getChatTheme").mockResolvedValue({} as never);
    vi.spyOn(chatRepo, "getChatReplay").mockReturnValue(new Promise(() => {}));
    vi.spyOn(chatRepo, "sendChatCommand").mockResolvedValue(undefined as never);
    vi.spyOn(chatRepo, "subscribeChatEvents").mockReturnValue(() => {});
    vi.spyOn(configRepo, "getAppConfig").mockResolvedValue(sampleConfig);
    vi.spyOn(perceptionRepo, "getPerceptionStatus").mockResolvedValue({
      chatSessionActive: true,
      config: {
        baseUrl: "http://127.0.0.1:8091/v1",
        diffThreshold: 0.05,
        enabled: false,
        frameMaxSide: 512,
        intervalSec: 2,
        model: "Qwen/Qwen3-VL-2B-Instruct",
        proactiveCooldownSec: 25,
        proactiveEnabled: true,
        reflexCooldownSec: 15,
        reflexEnabled: true,
        salienceThreshold: 0.78,
      },
      ingestUrl: "http://127.0.0.1:8787/api/perception/ingest",
      localServerSupported: false,
      runtime: null,
      setup: { localServerSupported: false, status: "remote_only" },
    });
    const startServerSpy = vi.spyOn(perceptionRepo, "startPerceptionLocalServer");
    vi.spyOn(perceptionRepo, "ingestPerception").mockResolvedValue({ accepted: true, ok: true });

    const cam = makeFakeStream("mobile-front");
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue(cam.stream) },
    });

    render(
      <ToastProvider>
        <MemoryRouter>
          <I18nProvider language="zh_CN">
            <ChatStagePage />
          </I18nProvider>
        </MemoryRouter>
      </ToastProvider>,
    );

    const videoCallBtn = await screen.findByRole("button", { name: "视频通话" });
    expect(videoCallBtn).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "共享屏幕" })).not.toBeInTheDocument();

    fireEvent.click(videoCallBtn);
    await waitFor(() => expect(screen.getByText("需配置远程视觉服务")).toBeInTheDocument());
    expect(startServerSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "直接开始视频" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "挂断" })).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "挂断" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "挂断" })).not.toBeInTheDocument());
  });
});
