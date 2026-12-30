import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_TTS_SERVER_URL, HTTPS_DEFAULT_TTS_SERVER_URL } from "../../../features/api-settings/apiSettingsUtils";
import { ApiSetupPanel } from "../../../features/onboarding/steps/ApiSetupPanel";
import { I18nProvider } from "../../../shared/i18n";
import { sampleConfig } from "../../../shared/platform/sampleData";
import { ToastProvider } from "../../../shared/ui";
import { stubViewport } from "../chat-workspace/viewport";

const mocks = vi.hoisted(() => ({
  cancelTtsBundleDownload: vi.fn(),
  downloadTtsBundle: vi.fn(),
  fetchLlmModels: vi.fn(),
  getAppConfig: vi.fn(),
  getTtsBundleRecommendation: vi.fn(),
  saveApiConfig: vi.fn(),
  testLlmConnection: vi.fn(),
}));

vi.mock("../../../entities/config/repository", () => ({
  cancelTtsBundleDownload: (...args: unknown[]) => mocks.cancelTtsBundleDownload(...args),
  configQueryKey: ["config"],
  downloadTtsBundle: (...args: unknown[]) => mocks.downloadTtsBundle(...args),
  fetchLlmModels: (...args: unknown[]) => mocks.fetchLlmModels(...args),
  getAppConfig: () => mocks.getAppConfig(),
  getTtsBundleRecommendation: (...args: unknown[]) => mocks.getTtsBundleRecommendation(...args),
  saveApiConfig: (...args: unknown[]) => mocks.saveApiConfig(...args),
  testLlmConnection: (...args: unknown[]) => mocks.testLlmConnection(...args),
  ttsBundleRecommendationQueryKey: ["tts", "bundleRecommendation"],
}));

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <I18nProvider language="zh_CN">
          <ApiSetupPanel />
        </I18nProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

/** The address and model appear once the service has a name. */
function chooseOwnService(provider: string) {
  fireEvent.click(screen.getByRole("radio", { name: /我用别的服务/ }));
  fireEvent.change(screen.getByLabelText("服务商"), { target: { value: provider } });
}

function appConfigForOnboarding(overrides: Partial<typeof sampleConfig.api_config> = {}) {
  return {
    ...sampleConfig,
    api_config: {
      ...sampleConfig.api_config,
      llm_api_key: { Deepseek: "sk-test" },
      llm_model: { Deepseek: "deepseek-chat" },
      tts_provider: "",
      gpt_sovits_url: "",
      gpt_sovits_api_path: "",
      ...overrides,
    },
  };
}

describe("ApiSetupPanel", () => {
  afterEach(() => vi.unstubAllGlobals());

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getTtsBundleRecommendation.mockResolvedValue({
      gpus: [{ device: "RTX 4090", vendor: "NVIDIA", vram_gb: 24 }],
      kind: "gptso",
      platform: "Windows",
    });
    mocks.getAppConfig.mockResolvedValue(appConfigForOnboarding());
    mocks.fetchLlmModels.mockResolvedValue([]);
    mocks.testLlmConnection.mockResolvedValue({ ok: true });
    mocks.saveApiConfig.mockImplementation(async (input) => input);
    mocks.downloadTtsBundle.mockResolvedValue({
      path: "/project/data/tts_bundles/installed/gpt_sovits_v2pro/GPT-SoVITS-v2pro",
      provider: "gpt-sovits",
    });
    mocks.cancelTtsBundleDownload.mockResolvedValue({
      id: "task-1",
      phase: "cancelled",
      progress: null,
      status: "cancelled",
    });
  });

  it("renders only the connection test button in the LLM card", async () => {
    renderPanel();

    expect(await screen.findByLabelText("基础地址")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "连通检测" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "获取模型" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "仅保存" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "测试并保存" })).not.toBeInTheDocument();
  });

  it("auto-fetches models on API key blur, auto-saves complete LLM config, and deduplicates repeat blur", async () => {
    mocks.getAppConfig.mockResolvedValue(
      appConfigForOnboarding({
        llm_api_key: { Deepseek: "" },
        llm_model: { Deepseek: "" },
      }),
    );
    mocks.fetchLlmModels.mockResolvedValue([
      { id: "deepseek-chat", tags: ["text"] },
      { id: "deepseek-reasoner", tags: ["text"] },
    ]);

    renderPanel();
    const apiKeyInput = await screen.findByLabelText("API Key");
    expect(mocks.fetchLlmModels).not.toHaveBeenCalled();

    fireEvent.change(apiKeyInput, { target: { value: "sk-live-123" } });
    fireEvent.blur(apiKeyInput);

    await waitFor(() => {
      expect(mocks.fetchLlmModels).toHaveBeenCalledTimes(1);
    });
    expect(mocks.fetchLlmModels).toHaveBeenCalledWith({
      apiKey: "sk-live-123",
      baseUrl: "https://api.deepseek.com/v1",
      provider: "Deepseek",
    });
    expect(await screen.findByText("已获取 2 个可用模型")).toBeInTheDocument();

    const modelInput = screen.getByRole("combobox", { name: "模型 ID" });
    expect(modelInput).toHaveValue("deepseek-chat");

    await waitFor(() => {
      expect(mocks.saveApiConfig).toHaveBeenCalled();
    });
    const autoSaved = mocks.saveApiConfig.mock.calls.at(-1)?.[0] as {
      llm_api_key: Record<string, string>;
      llm_model: Record<string, string>;
    };
    expect(autoSaved.llm_api_key.Deepseek).toBe("sk-live-123");
    expect(autoSaved.llm_model.Deepseek).toBe("deepseek-chat");

    fireEvent.focus(apiKeyInput);
    fireEvent.blur(apiKeyInput);
    expect(mocks.fetchLlmModels).toHaveBeenCalledTimes(1);

    fireEvent.change(modelInput, { target: { value: "deepseek-reasoner" } });
    fireEvent.blur(modelInput);
    await waitFor(() => {
      const updated = mocks.saveApiConfig.mock.calls.at(-1)?.[0] as {
        llm_model: Record<string, string>;
      };
      expect(updated.llm_model.Deepseek).toBe("deepseek-reasoner");
    });

    fireEvent.change(screen.getByLabelText("服务商"), { target: { value: "ChatGPT" } });
    expect(screen.getByRole("button", { name: "gpt-4o-mini" })).toBeDisabled();
  });

  it("passes the recommended bundle kind and shows hardware info", async () => {
    renderPanel();

    expect(await screen.findByLabelText("基础地址")).toBeInTheDocument();
    expect(await screen.findByText("NVIDIA RTX 4090 / 24 GB")).toBeInTheDocument();

    const downloadButton = screen.getByRole("button", { name: "一键下载语音包" });
    expect(downloadButton).toBeEnabled();
    fireEvent.click(downloadButton);

    await waitFor(() => {
      expect(mocks.downloadTtsBundle).toHaveBeenCalledTimes(1);
    });
    expect(mocks.downloadTtsBundle.mock.calls[0][0]).toEqual({ kind: "gptso" });
  });

  it("auto-saves TTS provider, URL, and path after bundle download and displays configured badge", async () => {
    mocks.getAppConfig.mockResolvedValue(
      appConfigForOnboarding({
        gpt_sovits_url: HTTPS_DEFAULT_TTS_SERVER_URL,
      }),
    );

    renderPanel();
    expect(await screen.findByLabelText("基础地址")).toBeInTheDocument();

    const downloadButton = screen.getByRole("button", { name: "一键下载语音包" });
    await waitFor(() => expect(downloadButton).toBeEnabled());
    fireEvent.click(downloadButton);

    await waitFor(() => {
      expect(mocks.saveApiConfig).toHaveBeenCalled();
    });

    const saved = mocks.saveApiConfig.mock.calls[0][0] as Record<string, unknown>;
    expect(saved.tts_provider).toBe("gpt-sovits");
    expect(saved.gpt_sovits_url).toBe(DEFAULT_TTS_SERVER_URL);
    expect(saved.gpt_sovits_api_path).toBe("/project/data/tts_bundles/installed/gpt_sovits_v2pro/GPT-SoVITS-v2pro");
    expect(await screen.findByText("已配置：GPT-SoVITS")).toBeInTheDocument();
  });

  it("preserves concurrently saved LLM settings when voice bundle download completes", async () => {
    mocks.getAppConfig.mockResolvedValue(
      appConfigForOnboarding({
        llm_api_key: { Deepseek: "" },
        llm_model: { Deepseek: "" },
      }),
    );

    let resolveDownload: (value: { path: string; provider: string }) => void = () => {};
    mocks.downloadTtsBundle.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDownload = resolve;
        }),
    );

    renderPanel();
    const downloadButton = await screen.findByRole("button", { name: "一键下载语音包" });
    await waitFor(() => expect(downloadButton).toBeEnabled());
    fireEvent.click(downloadButton);

    chooseOwnService("Deepseek");
    const modelInput = screen.getByRole("combobox", { name: "模型 ID" });
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: "sk-concurrent" } });
    fireEvent.change(modelInput, { target: { value: "deepseek-chat" } });
    fireEvent.blur(modelInput);

    await waitFor(() => {
      expect(mocks.saveApiConfig).toHaveBeenCalledTimes(1);
    });

    resolveDownload({
      path: "/project/data/tts_bundles/installed/gpt_sovits_v2pro/GPT-SoVITS-v2pro",
      provider: "gpt-sovits",
    });

    await waitFor(() => {
      expect(mocks.saveApiConfig).toHaveBeenCalledTimes(2);
    });
    const combinedSave = mocks.saveApiConfig.mock.calls[1][0] as {
      gpt_sovits_api_path: string;
      llm_api_key: Record<string, string>;
      llm_model: Record<string, string>;
      tts_provider: string;
    };
    expect(combinedSave.llm_api_key.Deepseek).toBe("sk-concurrent");
    expect(combinedSave.llm_model.Deepseek).toBe("deepseek-chat");
    expect(combinedSave.tts_provider).toBe("gpt-sovits");
    expect(combinedSave.gpt_sovits_api_path).toBe(
      "/project/data/tts_bundles/installed/gpt_sovits_v2pro/GPT-SoVITS-v2pro",
    );
  });

  it("does not mark unconfigured LLM as done after downloading a voice bundle", async () => {
    mocks.getAppConfig.mockResolvedValue(
      appConfigForOnboarding({
        llm_api_key: { Deepseek: "" },
        llm_model: { Deepseek: "" },
      }),
    );

    renderPanel();
    expect(await screen.findByLabelText("API Key")).toBeInTheDocument();
    expect(screen.queryByText("已完成")).not.toBeInTheDocument();

    const downloadButton = screen.getByRole("button", { name: "一键下载语音包" });
    await waitFor(() => expect(downloadButton).toBeEnabled());
    fireEvent.click(downloadButton);
    await waitFor(() => expect(mocks.saveApiConfig).toHaveBeenCalled());

    expect(screen.queryByText("已完成")).not.toBeInTheDocument();
  });

  it("allows retrying TTS hardware detection when recommendation fails and cancelling active download", async () => {
    mocks.getTtsBundleRecommendation.mockRejectedValueOnce(new Error("probe failed")).mockResolvedValueOnce({
      gpus: [{ device: "RTX 4090", vendor: "NVIDIA", vram_gb: 24 }],
      kind: "gptso",
      platform: "Windows",
    });

    let resolveDownload: (value: { path: string; provider: string }) => void = () => {};
    mocks.downloadTtsBundle.mockImplementationOnce((_input, options) => {
      options?.onTaskUpdate?.({
        cancelRequested: false,
        id: "tts-task-1",
        message: "downloading",
        phase: "download",
        progress: 0.4,
        status: "running",
      });
      return new Promise((resolve) => {
        resolveDownload = resolve;
      });
    });

    renderPanel();
    expect(await screen.findByRole("button", { name: "重试" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));

    expect(await screen.findByText("NVIDIA RTX 4090 / 24 GB")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "一键下载语音包" }));

    const cancelButton = await screen.findByRole("button", { name: "取消下载" });
    fireEvent.click(cancelButton);
    await waitFor(() => expect(mocks.cancelTtsBundleDownload).toHaveBeenCalledWith("tts-task-1"));

    resolveDownload({
      path: "/project/data/tts_bundles/installed/gpt_sovits_v2pro/GPT-SoVITS-v2pro",
      provider: "gpt-sovits",
    });
    await waitFor(() => expect(mocks.saveApiConfig).toHaveBeenCalled());
  });

  it("supports Ollama without an API key, auto-fetches on switch, auto-saves, and runs connection test", async () => {
    const baseConfig = appConfigForOnboarding({ llm_api_key: {}, llm_model: {} });
    mocks.getAppConfig.mockResolvedValue({
      ...baseConfig,
      adapter_catalog: {
        ...baseConfig.adapter_catalog,
        llm: [
          ...(baseConfig.adapter_catalog?.llm ?? []).filter((item) => item.value !== "Ollama"),
          { label: "Ollama", schema: {}, value: "Ollama" },
        ],
      },
    });
    mocks.fetchLlmModels.mockResolvedValue([{ id: "qwen2.5:7b", tags: ["text"] }]);

    renderPanel();
    await screen.findByLabelText("API Key");
    chooseOwnService("Deepseek");
    expect(screen.getByLabelText("模型 ID")).toHaveAttribute("placeholder", "deepseek-chat");

    fireEvent.change(screen.getByLabelText("服务商"), { target: { value: "Ollama" } });
    expect(screen.getByText("本地 Ollama 模型无需 API Key，留空即可。")).toBeInTheDocument();
    expect(screen.getByLabelText("模型 ID")).toHaveAttribute("placeholder", "qwen2.5:7b");

    await waitFor(() => expect(mocks.fetchLlmModels).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByLabelText("模型 ID")).toHaveValue("qwen2.5:7b"));

    const testConnection = screen.getByRole("button", { name: "连通检测" });
    expect(testConnection).toBeEnabled();
    fireEvent.click(testConnection);

    await waitFor(() => expect(mocks.saveApiConfig).toHaveBeenCalled());
    await waitFor(() => expect(mocks.testLlmConnection).toHaveBeenCalled());
    expect(await screen.findAllByText("连通检测通过")).not.toHaveLength(0);
  });

  it("disables the download button while the recommendation is loading", async () => {
    let resolveRecommendation: (value: unknown) => void = () => {};
    mocks.getTtsBundleRecommendation.mockReturnValue(
      new Promise((resolve) => {
        resolveRecommendation = resolve;
      }),
    );

    renderPanel();
    expect(await screen.findByLabelText("基础地址")).toBeInTheDocument();

    const downloadButton = screen.getByRole("button", { name: "一键下载语音包" });
    expect(downloadButton).toBeDisabled();

    resolveRecommendation({
      gpus: [{ device: "RTX 4090", vendor: "NVIDIA", vram_gb: 24 }],
      kind: "gptso",
      platform: "Windows",
    });

    await waitFor(() => {
      expect(downloadButton).toBeEnabled();
    });
  });

  it("collapses the voice download section with a built-in badge when Qwen3-TTS GGUF is ready", async () => {
    mocks.getAppConfig.mockResolvedValue({
      ...appConfigForOnboarding({
        tts_provider: "qwen3-tts-gguf",
        gpt_sovits_url: "http://127.0.0.1:9882",
      }),
      tts_bundle_installed_paths: {
        "qwen3-tts-gguf": "/project/data/models/qwen3-tts-gguf",
      },
    });

    renderPanel();
    expect(await screen.findByLabelText("基础地址")).toBeInTheDocument();

    expect(screen.getByText("已内置 Qwen3-TTS")).toBeInTheDocument();
    const voiceSummaryText = screen.getByText(/已内置开箱即用的 Qwen3-TTS 语音/);
    const detailsEl = voiceSummaryText.closest("details");
    expect(detailsEl).not.toBeNull();
    expect(detailsEl?.open).toBe(false);
    expect(screen.getByText(/如果想让音色更接近角色原声/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "一键下载语音包" })).toBeEnabled());
  });

  it("does not call the built-in voice ready when Qwen3-TTS GGUF is selected without verified local assets", async () => {
    mocks.getAppConfig.mockResolvedValue(
      appConfigForOnboarding({
        tts_provider: "qwen3-tts-gguf",
        gpt_sovits_url: "http://127.0.0.1:9882",
      }),
    );

    renderPanel();
    expect(await screen.findByLabelText("基础地址")).toBeInTheDocument();

    expect(screen.queryByText("已内置 Qwen3-TTS")).not.toBeInTheDocument();
    expect(screen.queryByText(/已内置开箱即用的 Qwen3-TTS 语音/)).not.toBeInTheDocument();
    const downloadButton = screen.getByRole("button", { name: "一键下载语音包" });
    const detailsEl = downloadButton.closest("details");
    expect(detailsEl).not.toBeNull();
    // Voice is an extra: the step shows the AI first and keeps this folded.
    expect(detailsEl?.open).toBe(false);
    await waitFor(() => expect(downloadButton).toBeEnabled());
  });

  it("opens quick free-tier LLM presets modal on the phone and applies preset", async () => {
    stubViewport(true);
    mocks.getAppConfig.mockResolvedValue(appConfigForOnboarding({ llm_api_key: {}, llm_model: {} }));

    renderPanel();
    const providerSelect = await screen.findByLabelText("服务商");
    expect(screen.queryByTestId("llm-quick-presets")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "想免费获取？" }));
    const trigger = screen.getByRole("button", { name: "想免费获取？" });
    expect(trigger.closest(".llm-quick-presets-title-row")?.querySelector("h3")).not.toBeNull();
    expect(screen.getByTestId("llm-quick-presets")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "一键填入" })[0]);
    expect(screen.queryByTestId("llm-quick-presets")).not.toBeInTheDocument();
    expect(providerSelect).toHaveValue("智谱");
    expect(screen.getByLabelText("基础地址")).toHaveValue("https://open.bigmodel.cn/api/paas/v4");
    expect(screen.getByLabelText("模型 ID")).toHaveValue("glm-4-flash");
  });

  it.each(["phone", "wide screen"])(
    "tests the connection with the first press after typing on a %s",
    async (screenSize) => {
      stubViewport(screenSize === "phone");
      mocks.getAppConfig.mockResolvedValue(
        appConfigForOnboarding({ llm_api_key: {}, llm_model: { Deepseek: "deepseek-chat" } }),
      );
      mocks.fetchLlmModels.mockReturnValue(new Promise(() => undefined));
      renderPanel();
      const apiKeyInput = await screen.findByLabelText("API Key");
      act(() => apiKeyInput.focus());
      fireEvent.change(apiKeyInput, { target: { value: "sk-live-123" } });

      // As a browser does it: a press takes the focus along, unless the button declines.
      const button = screen.getByRole("button", { name: "连通检测" });
      if (fireEvent.mouseDown(button)) {
        act(() => button.focus());
      }
      // A line that comes in now would move the button away under the finger.
      expect(screen.queryByText("正在自动获取模型列表...")).not.toBeInTheDocument();
      fireEvent.mouseUp(button);
      fireEvent.click(button);

      await waitFor(() =>
        expect(mocks.testLlmConnection).toHaveBeenCalledWith(
          expect.objectContaining({ apiKey: "sk-live-123", model: "deepseek-chat" }),
        ),
      );
      expect(mocks.fetchLlmModels).toHaveBeenCalledOnce();
      expect(screen.getByText("正在自动获取模型列表...")).toBeInTheDocument();
    },
  );

  it("hides the desktop local VoiceBundleCard on pure mobile runtime", async () => {
    vi.stubEnv("VITE_SHINSEKAI_TARGET", "mobile");
    window.history.replaceState({}, "", "/?shinsekai_bridge=http%3A%2F%2F127.0.0.1%3A41261#/");
    try {
      renderPanel();
      expect(await screen.findByLabelText("基础地址")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "一键下载语音包" })).not.toBeInTheDocument();
      expect(mocks.getTtsBundleRecommendation).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      window.history.replaceState({}, "", "/");
    }
  });
});
