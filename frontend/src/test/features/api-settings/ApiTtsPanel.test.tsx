import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiSettingsPage } from "../../../features/api-settings/ApiSettingsPage";
import { AppStateProvider } from "../../../shared/app-state/AppState";
import { I18nProvider } from "../../../shared/i18n";
import { sampleConfig } from "../../../shared/platform/sampleData";
import { ToastProvider } from "../../../shared/ui";

const mocks = vi.hoisted(() => ({
  getAppConfig: vi.fn(),
  getChatSnapshot: vi.fn(),
  getMemoryStatus: vi.fn(),
  getModelAssetStatus: vi.fn(),
  getTtsBundleRecommendation: vi.fn(),
  refreshRuntimeStatus: vi.fn(),
  saveApiConfig: vi.fn(),
  saveSystemConfig: vi.fn(),
  updateRuntimeStatusFromSnapshot: vi.fn(),
  useChatLaunchGuard: vi.fn(),
}));

vi.mock("../../../entities/config/repository", () => ({
  cancelTtsBundleDownload: vi.fn(),
  configQueryKey: ["config"],
  downloadTtsBundle: vi.fn(),
  fetchLlmModels: vi.fn().mockResolvedValue([]),
  getAppConfig: () => mocks.getAppConfig(),
  getMemoryStatus: (...args: unknown[]) => mocks.getMemoryStatus(...args),
  getTtsBundleRecommendation: (...args: unknown[]) => mocks.getTtsBundleRecommendation(...args),
  saveApiConfig: (...args: unknown[]) => mocks.saveApiConfig(...args),
  saveSystemConfig: (...args: unknown[]) => mocks.saveSystemConfig(...args),
  testComfyuiConnection: vi.fn(),
  testLlmConnection: vi.fn(),
  ttsBundleRecommendationQueryKey: ["tts", "bundleRecommendation"],
}));

vi.mock("../../../entities/chat/repository", () => ({
  chatQueryKey: ["chat"],
  getChatSnapshot: () => mocks.getChatSnapshot(),
  installMissingRuntimeDependency: vi.fn(),
  resumeLastChat: vi.fn(),
}));

vi.mock("../../../features/chat-startup/useChatLaunchGuard", () => ({
  useChatLaunchGuard: () => mocks.useChatLaunchGuard(),
}));

vi.mock("../../../entities/model-assets/repository", () => ({
  downloadModelAsset: vi.fn(),
  getModelAssetStatus: (...args: unknown[]) => mocks.getModelAssetStatus(...args),
}));

vi.mock("../../../shared/desktop/desktopApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../shared/desktop/desktopApi")>()),
  restartDesktopBridge: vi.fn(),
}));

function renderPage(children: ReactNode = <ApiSettingsPage />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <AppStateProvider>
          <I18nProvider language="zh_CN">{children}</I18nProvider>
        </AppStateProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

function configWithFishCloudTts(provider = "fish-audio-cloud") {
  return {
    ...sampleConfig,
    adapter_catalog: {
      ...sampleConfig.adapter_catalog!,
      tts: [
        ...sampleConfig.adapter_catalog!.tts.filter(
          (item) => item.value !== "fish-audio-cloud" && item.value !== "fish-audio-gguf",
        ),
        {
          label: "Fish Audio Cloud",
          schema: {
            api_key: {
              default: "",
              label: "Fish Audio API Key",
              labelKey: "ops.api.tts.fishAudio.extra.apiKey",
              secret: true,
              type: "str",
            },
            reference_id: {
              default: "",
              label: "Default Reference Voice ID",
              labelKey: "ops.api.tts.fishAudio.extra.referenceId",
              type: "str",
            },
            base_url: {
              default: "https://api.fish.audio",
              label: "API Base URL",
              labelKey: "api.tts.cloud.extra.baseUrl",
              type: "str",
            },
          },
          value: "fish-audio-cloud",
        },
        {
          label: "Fish Audio S2 Pro (Local GGUF)",
          schema: {
            model_path: {
              default: "",
              label: "Backbone GGUF Model Path",
              labelKey: "ops.api.tts.fishAudio.extra.modelPath",
              type: "str",
            },
            n_gpu_layers: {
              default: -1,
              label: "GPU Offload Layers (-ngl)",
              labelKey: "ops.api.tts.fishAudio.extra.nGpuLayers",
              type: "int",
            },
          },
          value: "fish-audio-gguf",
        },
      ],
    },
    api_config: {
      ...sampleConfig.api_config,
      gpt_sovits_api_path: "",
      llm_api_key: { Deepseek: "sk-test" },
      llm_model: { Deepseek: "deepseek-chat" },
      tts_provider: provider,
    },
  };
}

describe("ApiTtsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useChatLaunchGuard.mockReturnValue({
      refreshRuntimeStatus: mocks.refreshRuntimeStatus,
      runtimeLaunchDisabled: false,
      updateRuntimeStatusFromSnapshot: mocks.updateRuntimeStatusFromSnapshot,
    });
    mocks.getTtsBundleRecommendation.mockResolvedValue({ gpus: [], kind: "genie", platform: "linux" });
    mocks.getChatSnapshot.mockResolvedValue({
      dialogText: "",
      inputDraft: "",
      options: [],
      sprites: [],
      status: "idle",
    });
    mocks.getModelAssetStatus.mockResolvedValue({
      assetId: "asr.faster-whisper",
      cached: false,
      downloadable: true,
      repoId: "owner/custom-whisper",
      source: "huggingface",
      title: "Whisper ASR",
      variant: "owner/custom-whisper",
    });
    mocks.getMemoryStatus.mockResolvedValue({ modelCached: false, status: "not_started" });
    mocks.saveApiConfig.mockImplementation(async (api) => api);
    mocks.saveSystemConfig.mockImplementation(async (sys) => sys);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    window.localStorage.clear();
  });

  it("shows primary cloud TTS options immediately and collapses advanced controls in the TTS section", async () => {
    mocks.getAppConfig.mockResolvedValue(configWithFishCloudTts("fish-audio-cloud"));
    renderPage();

    const ttsHeading = await screen.findByRole("heading", { name: "语音合成（TTS）" });
    const ttsSection = document.getElementById("api-tts")!;
    expect(ttsHeading.closest("section")).toBe(ttsSection);
    expect(document.getElementById("api-tts-extra")).toBeNull();

    const visionSection = document.getElementById("api-vision")!;
    const linksSection = document.getElementById("api-links")!;
    expect(ttsSection.compareDocumentPosition(visionSection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(visionSection.compareDocumentPosition(linksSection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Primary fields (api_key, reference_id) are immediately reachable; base_url is in collapsed Advanced.
    const apiKeyInput = screen.getByLabelText("Fish Audio API Key");
    const advancedSummary = screen.getByText("高级语音与分句设置");
    const advancedDetails = advancedSummary.closest("details")!;
    expect(advancedDetails.open).toBe(false);
    fireEvent.click(advancedSummary);
    expect(advancedDetails.open).toBe(true);
    expect(screen.getByLabelText("API Base URL")).toBeInTheDocument();

    fireEvent.change(apiKeyInput, { target: { value: "sk-fish-updated" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(mocks.saveApiConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          tts_provider: "fish-audio-cloud",
          tts_extra_configs: expect.objectContaining({
            "fish-audio-cloud": expect.objectContaining({
              api_key: "sk-fish-updated",
            }),
          }),
        }),
      ),
    );
  });

  it("separates local Fish Audio GGUF mode cleanly from cloud parameters", async () => {
    mocks.getAppConfig.mockResolvedValue(configWithFishCloudTts("fish-audio-gguf"));
    renderPage();

    await screen.findByRole("heading", { name: "语音合成（TTS）" });
    expect(screen.getByRole("radio", { name: /本地 \/ 自建服务/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByLabelText("Fish Audio GGUF 服务 URL")).toBeInTheDocument();
    expect(screen.queryByLabelText("Fish Audio API Key")).not.toBeInTheDocument();
  });

  it("hides provider and advanced fields when TTS mode is off", async () => {
    mocks.getAppConfig.mockResolvedValue(configWithFishCloudTts("none"));
    renderPage();

    await screen.findByRole("heading", { name: "语音合成（TTS）" });
    expect(screen.getByRole("radio", { name: /关闭语音/ })).toHaveAttribute("aria-checked", "true");
    expect(document.querySelector(".tts-setup__advanced")).toBeNull();
  });

  it("passes workspace characters through ApiTtsPanel and saves character voice mappings", async () => {
    mocks.getAppConfig.mockResolvedValue({
      ...sampleConfig,
      api_config: {
        ...sampleConfig.api_config,
        llm_api_key: { Deepseek: "sk-test", 硅基流动: "sk-sf" },
        llm_model: { Deepseek: "deepseek-chat" },
        tts_provider: "siliconflow-tts",
      },
    });
    renderPage();

    await screen.findByRole("heading", { name: "语音合成（TTS）" });
    const voiceMapGroup = screen.getByRole("group", { name: "按角色音色映射" });
    fireEvent.click(within(voiceMapGroup).getByRole("button", { name: "编辑" }));
    fireEvent.click(screen.getByRole("combobox", { name: "角色 1" }));
    fireEvent.click(screen.getByRole("option", { name: "Nanami" }));
    fireEvent.change(screen.getByLabelText("音色 ID 1"), {
      target: { value: "FunAudioLLM/CosyVoice2-0.5B:claire" },
    });

    const dialog = screen.getByRole("dialog", { name: "按角色音色映射" });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(mocks.saveApiConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          tts_provider: "siliconflow-tts",
          tts_extra_configs: expect.objectContaining({
            "siliconflow-tts": expect.objectContaining({
              character_voices: "Nanami=FunAudioLLM/CosyVoice2-0.5B:claire",
            }),
          }),
        }),
      ),
    );
  });

  it("keeps cloud-only TTS visible on Android/mobile while hiding local TTS and other desktop panels", async () => {
    vi.stubEnv("VITE_SHINSEKAI_TARGET", "mobile");
    mocks.getAppConfig.mockResolvedValue({
      ...sampleConfig,
      api_config: {
        ...sampleConfig.api_config,
        llm_api_key: { Deepseek: "sk-test", 硅基流动: "sk-sf" },
        llm_model: { Deepseek: "deepseek-chat" },
        tts_provider: "siliconflow-tts",
      },
    });
    renderPage();

    await screen.findByRole("heading", { name: "语音合成（TTS）" });
    const ttsSection = document.getElementById("api-tts")!;
    expect(ttsSection).not.toBeNull();
    expect(
      within(ttsSection)
        .getAllByRole("radio")
        .map((el) => el.textContent),
    ).toEqual([expect.stringContaining("关闭语音"), expect.stringContaining("云端 API")]);
    expect(screen.queryByRole("radio", { name: /本地 \/ 自建服务/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "选择整合包" })).not.toBeInTheDocument();
    expect(mocks.getTtsBundleRecommendation).not.toHaveBeenCalled();

    for (const hiddenId of ["api-vision", "api-perception", "api-memory", "api-knowledge", "api-t2i", "api-asr"]) {
      expect(document.getElementById(hiddenId)).toBeNull();
    }
  });
});
