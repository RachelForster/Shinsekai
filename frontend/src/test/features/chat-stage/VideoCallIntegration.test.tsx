/// <reference types="vitest/jsdom" />

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as chatRepo from "../../../entities/chat/repository";
import * as configRepo from "../../../entities/config/repository";
import * as modelAssetsRepo from "../../../entities/model-assets/repository";
import * as perceptionRepo from "../../../entities/perception/repository";
import { API_SETTINGS_SECTIONS } from "../../../features/api-settings/apiSections";
import { PerceptionSettingsSection } from "../../../features/api-settings/PerceptionSettingsSection";
import { ChatStagePage } from "../../../features/chat-stage/ChatStagePage";
import {
  chatStageRuntimeConfigVersion,
  defaultChatStageRuntimeConfig,
} from "../../../features/chat-stage/runtimeConfig";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import * as runtimeTarget from "../../../shared/platform/runtimeTarget";
import { sampleChatSnapshot, sampleConfig } from "../../../shared/platform/sampleData";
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

function mockChatPageStageRepos() {
  const chatSnap = makeChatSnapshot();
  vi.spyOn(chatRepo, "getChatSnapshot").mockResolvedValue(chatSnap);
  vi.spyOn(chatRepo, "getChatHistory").mockResolvedValue(chatSnap.historyEntries ?? []);
  vi.spyOn(chatRepo, "getChatHistoryVoice").mockResolvedValue([]);
  vi.spyOn(chatRepo, "getChatTheme").mockResolvedValue({} as never);
  vi.spyOn(chatRepo, "getChatReplay").mockReturnValue(new Promise(() => {}));
  vi.spyOn(chatRepo, "sendChatCommand").mockResolvedValue(undefined as never);
  vi.spyOn(chatRepo, "subscribeChatEvents").mockReturnValue(() => {});
  vi.spyOn(configRepo, "getAppConfig").mockResolvedValue(sampleConfig);
}

describe("Video call mobile settings and ChatStagePage integration", () => {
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
    vi.restoreAllMocks();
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

    render(
      <I18nProvider language="zh_CN">
        <ToastProvider>
          <PerceptionSettingsSection draft={sampleConfig.api_config} id="api-perception" onChange={vi.fn()} />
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

  it("keeps desktop-only local perception controls hidden on mobile even when status probe fails", async () => {
    vi.spyOn(runtimeTarget, "getRuntimeTarget").mockReturnValue("mobile");
    vi.spyOn(runtimeTarget, "isStandaloneRuntimeActive").mockReturnValue(false);
    vi.spyOn(runtimeTarget, "isDesktopOnlyFeaturesHidden").mockReturnValue(true);
    vi.spyOn(perceptionRepo, "getPerceptionStatus").mockRejectedValue(new Error("offline"));

    render(
      <I18nProvider language="zh_CN">
        <ToastProvider>
          <PerceptionSettingsSection draft={sampleConfig.api_config} id="api-perception" onChange={vi.fn()} />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.queryByRole("button", { name: "启动本地服务" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "使用 Q4 GGUF" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "本地 OCR" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "测试连接" })).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "启动本地服务" })).not.toBeInTheDocument();
  });

  it("shows Video Call without Screen Share on mobile ChatStagePage and handles remote_only preflight", async () => {
    vi.spyOn(runtimeTarget, "getRuntimeTarget").mockReturnValue("mobile");
    vi.spyOn(runtimeTarget, "isStandaloneRuntimeActive").mockReturnValue(false);
    vi.spyOn(runtimeTarget, "isDesktopOnlyFeaturesHidden").mockReturnValue(true);
    mockChatPageStageRepos();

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

    const moreControlsBtn = await screen.findByRole("button", { name: "更多操作" });
    fireEvent.click(moreControlsBtn);
    const menu = screen.getByRole("menu", { name: "更多操作" });
    const videoCallBtn = await waitFor(() => {
      const item = Array.from(menu.querySelectorAll('[role="menuitem"]')).find((el) =>
        el.textContent?.includes("视频通话"),
      );
      expect(item).toBeTruthy();
      return item as HTMLElement;
    });
    expect(
      Array.from(menu.querySelectorAll('[role="menuitem"]')).some((el) => el.textContent?.includes("共享屏幕")),
    ).toBe(false);

    fireEvent.click(videoCallBtn);
    await waitFor(() => expect(screen.getByText("需配置远程视觉服务")).toBeInTheDocument());
    expect(startServerSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "直接开始视频" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "挂断" })).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "挂断" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "挂断" })).not.toBeInTheDocument());
  });

  it("exits mini-avatar mode when starting a video call so VideoCallOverlay controls remain accessible", async () => {
    vi.spyOn(runtimeTarget, "getRuntimeTarget").mockReturnValue("desktop");
    vi.spyOn(runtimeTarget, "isStandaloneRuntimeActive").mockReturnValue(false);
    vi.spyOn(runtimeTarget, "isDesktopOnlyFeaturesHidden").mockReturnValue(false);
    window.localStorage.setItem(
      "shinsekai-chat-stage-runtime-config",
      JSON.stringify({
        config: { ...defaultChatStageRuntimeConfig, miniAvatarMode: true },
        version: chatStageRuntimeConfigVersion,
      }),
    );
    mockChatPageStageRepos();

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
      localServerSupported: true,
      localServer: {
        baseUrl: "http://127.0.0.1:8091/v1",
        detectedPythonPath: "",
        error: "",
        localServerSupported: true,
        logs: [],
        managed: false,
        model: "Qwen/Qwen3-VL-2B-Instruct",
        pid: null,
        pythonPath: "",
        running: true,
        starting: false,
        state: "running",
      },
      health: {
        baseUrl: "http://127.0.0.1:8091/v1",
        configuredModel: "Qwen/Qwen3-VL-2B-Instruct",
        modelPresent: true,
        models: ["Qwen/Qwen3-VL-2B-Instruct"],
        ok: true,
      },
      runtime: null,
      setup: { localServerSupported: true, status: "ready" },
    });
    vi.spyOn(perceptionRepo, "ingestPerception").mockResolvedValue({ accepted: true, ok: true });
    const cam = makeFakeStream("mini-front");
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

    const plusBtn = await screen.findByRole("button", { name: "更多输入操作" });
    fireEvent.click(plusBtn);
    fireEvent.click(await screen.findByRole("button", { name: "视频通话" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "挂断" })).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "关摄像头" })).toBeInTheDocument();
  });
});
