import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { configQueryKey } from "../../../entities/config/repository";
import { ApiSettingsPage } from "../../../features/api-settings/ApiSettingsPage";
import { setMobileAccessPreference } from "../../../features/mobile-access/useMobileAccessPreference";
import { reloadPluginService } from "../../../features/plugin-manager/pluginReload";
import { AppStateProvider } from "../../../shared/app-state/AppState";
import { I18nProvider } from "../../../shared/i18n";
import { PlatformRequestError } from "../../../shared/platform/errors";
import { sampleConfig } from "../../../shared/platform/sampleData";
import { ToastProvider } from "../../../shared/ui";
import { stubViewport } from "../chat-workspace/viewport";

const mocks = vi.hoisted(() => ({
  cancelTtsBundleDownload: vi.fn(),
  downloadTtsBundle: vi.fn(),
  fetchLlmModels: vi.fn(),
  getAppConfig: vi.fn(),
  getChatSnapshot: vi.fn(),
  getMemoryStatus: vi.fn(),
  getModelAssetStatus: vi.fn(),
  getTtsBundleRecommendation: vi.fn(),
  installMissingRuntimeDependency: vi.fn(),
  refreshRuntimeStatus: vi.fn(),
  restartDesktopBridge: vi.fn(),
  resumeLastChat: vi.fn(),
  saveApiConfig: vi.fn(),
  saveSystemConfig: vi.fn(),
  showChatSurface: vi.fn(),
  testLlmConnection: vi.fn(),
  testComfyuiConnection: vi.fn(),
  updateRuntimeStatusFromSnapshot: vi.fn(),
  useChatLaunchGuard: vi.fn(),
}));

vi.mock("../../../entities/config/repository", () => ({
  cancelTtsBundleDownload: (...args: unknown[]) => mocks.cancelTtsBundleDownload(...args),
  configQueryKey: ["config"],
  downloadTtsBundle: (...args: unknown[]) => mocks.downloadTtsBundle(...args),
  fetchLlmModels: (...args: unknown[]) => mocks.fetchLlmModels(...args),
  getAppConfig: () => mocks.getAppConfig(),
  getMemoryStatus: (...args: unknown[]) => mocks.getMemoryStatus(...args),
  getTtsBundleRecommendation: (...args: unknown[]) => mocks.getTtsBundleRecommendation(...args),
  saveApiConfig: (...args: unknown[]) => mocks.saveApiConfig(...args),
  saveSystemConfig: (...args: unknown[]) => mocks.saveSystemConfig(...args),
  testLlmConnection: (...args: unknown[]) => mocks.testLlmConnection(...args),
  testComfyuiConnection: (...args: unknown[]) => mocks.testComfyuiConnection(...args),
  ttsBundleRecommendationQueryKey: ["tts", "bundleRecommendation"],
}));

vi.mock("../../../entities/chat/repository", () => ({
  chatQueryKey: ["chat"],
  getChatSnapshot: () => mocks.getChatSnapshot(),
  installMissingRuntimeDependency: (...args: unknown[]) => mocks.installMissingRuntimeDependency(...args),
  resumeLastChat: (...args: unknown[]) => mocks.resumeLastChat(...args),
}));

vi.mock("../../../features/chat-startup/useChatLaunchGuard", () => ({
  useChatLaunchGuard: () => mocks.useChatLaunchGuard(),
}));

vi.mock("../../../entities/model-assets/repository", () => ({
  downloadModelAsset: vi.fn(),
  getModelAssetStatus: (...args: unknown[]) => mocks.getModelAssetStatus(...args),
}));

vi.mock("../../../shared/desktop/chatWindow", () => ({
  showChatSurface: (...args: unknown[]) => mocks.showChatSurface(...args),
}));

vi.mock("../../../shared/desktop/desktopApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../shared/desktop/desktopApi")>()),
  restartDesktopBridge: () => mocks.restartDesktopBridge(),
}));

function renderPage(
  children: ReactNode = <ApiSettingsPage />,
  language: "en" | "ja" | "zh_CN" = "zh_CN",
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <AppStateProvider>
          <I18nProvider language={language}>{children}</I18nProvider>
        </AppStateProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

function appConfigForTts(ttsProvider: string) {
  return {
    ...sampleConfig,
    api_config: {
      ...sampleConfig.api_config,
      gpt_sovits_api_path: "",
      gpt_sovits_url: "http://127.0.0.1:9880",
      llm_api_key: { Deepseek: "sk-test" },
      llm_model: { Deepseek: "deepseek-chat" },
      tts_provider: ttsProvider,
    },
  };
}

function validAppConfig() {
  return {
    ...sampleConfig,
    api_config: {
      ...sampleConfig.api_config,
      gpt_sovits_api_path: "",
      llm_api_key: { Deepseek: "sk-test" },
      llm_model: { Deepseek: "deepseek-chat" },
      tts_provider: "none",
    },
  };
}

describe("ApiSettingsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setMobileAccessPreference(false);
    mocks.useChatLaunchGuard.mockReturnValue({
      refreshRuntimeStatus: mocks.refreshRuntimeStatus,
      runtimeLaunchDisabled: false,
      updateRuntimeStatusFromSnapshot: mocks.updateRuntimeStatusFromSnapshot,
    });
    mocks.getTtsBundleRecommendation.mockResolvedValue({
      gpus: [],
      kind: "genie",
      platform: "linux",
    });
    mocks.fetchLlmModels.mockResolvedValue([]);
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
    mocks.installMissingRuntimeDependency.mockResolvedValue({ message: "installed" });
    mocks.resumeLastChat.mockResolvedValue({ sessionId: "session-1" });
    mocks.saveApiConfig.mockResolvedValue(sampleConfig.api_config);
    mocks.saveSystemConfig.mockResolvedValue(sampleConfig.system_config);
  });

  afterEach(() => {
    cleanup();
    setMobileAccessPreference(false);
  });

  it("saves the Q4 GGUF switch independently of the regular perception model", async () => {
    const config = validAppConfig();
    mocks.getAppConfig.mockResolvedValue({
      ...config,
      api_config: {
        ...config.api_config,
        perception_model: "custom-vision-model",
        perception_use_gguf: false,
      },
    });
    mocks.saveApiConfig.mockImplementation(async (api) => api);
    renderPage();
    await screen.findByRole("heading", { name: "AI 服务设置" });
    const saveButton = screen.getByRole("button", { name: "保存" });
    const resumeButton = screen.getByRole("button", { name: "加载上次聊天并启动" });
    expect(resumeButton.parentElement).toBe(saveButton.parentElement);
    expect(resumeButton.compareDocumentPosition(saveButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByText("实时感知与游戏反应", { selector: "summary" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "使用 Q4 GGUF" }));
    expect(screen.getByRole("checkbox", { name: "使用 Q4 GGUF" })).toBeChecked();
    fireEvent.click(saveButton);
    await waitFor(() =>
      expect(mocks.saveApiConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          perception_model: "custom-vision-model",
          perception_use_gguf: true,
        }),
      ),
    );
  });

  it.each([
    ["a wide window", false, 1],
    ["a phone, which has it on its settings screen", true, 0],
  ])("offers the API usage in its header on %s", async (_where, phone, count) => {
    stubViewport(phone);
    try {
      mocks.getAppConfig.mockResolvedValue(validAppConfig());
      renderPage();
      await screen.findByRole("button", { name: "保存" });
      expect(screen.queryAllByRole("button", { name: "API 用量" })).toHaveLength(count);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("places vision understanding and long-term memory after TTS in the navigation and page", async () => {
    mocks.getAppConfig.mockResolvedValue(validAppConfig());

    renderPage();

    await screen.findByRole("heading", { name: "AI 服务设置" });
    const navigation = screen.getByRole("navigation", { name: "AI 服务设置" });
    expect(
      within(navigation)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual([
      "语言与外观",
      "LLM",
      "语音模块",
      "视觉理解",
      "实时反应",
      "长期记忆",
      "资料检索",
      "图像生成",
      "语音输入",
      "任务助手",
      "资源与说明",
    ]);

    const ttsSection = document.getElementById("api-tts")!;
    const visionSection = document.getElementById("api-vision")!;
    const perceptionSection = document.getElementById("api-perception")!;
    const memorySection = document.getElementById("api-memory")!;
    expect(ttsSection.compareDocumentPosition(visionSection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(visionSection.compareDocumentPosition(perceptionSection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(perceptionSection.compareDocumentPosition(memorySection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows a newly loaded ASR adapter and its fields when returning to settings after plugin reload", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 5 * 60 * 1000 } },
    });
    const config = validAppConfig();
    mocks.getAppConfig.mockResolvedValue(config);
    await client.prefetchQuery({ queryKey: configQueryKey, queryFn: () => mocks.getAppConfig() });

    const initialPage = renderPage(<ApiSettingsPage />, "zh_CN", client);
    await screen.findByRole("heading", { name: "AI 服务设置" });
    fireEvent.click(screen.getByText("语音输入（ASR）", { selector: "summary" }));
    const initialProviderField = screen.getByText("识别引擎").closest("label")!;
    fireEvent.click(within(initialProviderField).getByRole("combobox"));
    expect(screen.queryByRole("option", { name: "Plugin Speech" })).not.toBeInTheDocument();
    initialPage.unmount();

    mocks.getAppConfig.mockResolvedValue({
      ...config,
      adapter_catalog: {
        ...config.adapter_catalog,
        asr: [
          ...config.adapter_catalog!.asr,
          {
            label: "Plugin Speech",
            schema: {
              endpoint: { default: "http://localhost:9000", label: "Plugin speech endpoint", type: "str" },
            },
            value: "plugin_speech",
          },
        ],
      },
    });
    mocks.restartDesktopBridge.mockResolvedValue({ bridgeUrl: "http://127.0.0.1:8787" });
    const healthFetch = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      json: async () => ({ ok: true, plugins: { status: "ready" } }),
      ok: true,
      status: 200,
    } as Response);

    try {
      await reloadPluginService(client);
      renderPage(<ApiSettingsPage />, "zh_CN", client);

      await screen.findByRole("heading", { name: "AI 服务设置" });
      fireEvent.click(screen.getByText("语音输入（ASR）", { selector: "summary" }));
      const providerField = screen.getByText("识别引擎").closest("label")!;
      fireEvent.click(within(providerField).getByRole("combobox"));
      fireEvent.click(await screen.findByRole("option", { name: "Plugin Speech" }));

      expect(await screen.findByLabelText("Plugin speech endpoint")).toHaveValue("http://localhost:9000");
      expect(screen.getByLabelText("Plugin speech endpoint")).toBeVisible();
    } finally {
      healthFetch.mockRestore();
      client.clear();
    }
  });

  it.each([
    ["genie-tts", "Genie TTS 服务启动路径"],
    ["gpt-sovits", "GPT-SoVITS 服务启动路径"],
    ["index-tts", "IndexTTS 服务启动路径"],
  ])("shows a field error when %s startup path is empty", async (ttsProvider, pathLabel) => {
    mocks.getAppConfig.mockResolvedValue(appConfigForTts(ttsProvider));

    renderPage();

    expect(await screen.findByRole("heading", { name: "AI 服务设置" })).toBeInTheDocument();
    expect(screen.getByLabelText(pathLabel)).toHaveValue("");

    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(
      await screen.findByText("本地 TTS 引擎需要填写服务启动路径。", { selector: ".field-error" }),
    ).toBeInTheDocument();
    await waitFor(() => expect(mocks.saveApiConfig).not.toHaveBeenCalled());
  });

  it("prefills local TTS startup path from the installed bundle directory", async () => {
    mocks.getAppConfig.mockResolvedValue({
      ...appConfigForTts("genie-tts"),
      tts_bundle_installed_paths: {
        "genie-tts": "/project/data/tts_bundles/installed/genie_tts_server/Genie-TTS-Server",
      },
    });

    renderPage();

    expect(await screen.findByLabelText("Genie TTS 服务启动路径")).toHaveValue(
      "/project/data/tts_bundles/installed/genie_tts_server/Genie-TTS-Server",
    );
  });

  it("saves valid API/system settings and resumes the last chat", async () => {
    const config = validAppConfig();
    mocks.getAppConfig.mockResolvedValue(config);
    mocks.saveApiConfig.mockImplementation(async (api) => api);
    mocks.saveSystemConfig.mockImplementation(async (system) => system);
    mocks.resumeLastChat.mockResolvedValue({
      dialogText: "继续聊天",
      historyPath: "data/chat_history/default.json",
      inputDraft: "",
      options: [],
      sprites: [],
      status: "idle",
      statusMessage: "已恢复",
    });

    renderPage();

    expect(await screen.findByRole("heading", { name: "AI 服务设置" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(mocks.saveApiConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          llm_api_key: { Deepseek: "sk-test" },
          llm_model: { Deepseek: "deepseek-chat" },
          tts_provider: "none",
        }),
      ),
    );
    expect(mocks.saveSystemConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        ui_language: "zh_CN",
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "加载上次聊天并启动" }));

    await waitFor(() => expect(mocks.resumeLastChat).toHaveBeenCalledTimes(1));
    expect(mocks.resumeLastChat).toHaveBeenCalledWith(
      { onTaskUpdate: expect.any(Function) },
      { enableMobileAccess: false },
    );
    await waitFor(() =>
      expect(mocks.showChatSurface).toHaveBeenCalledWith({
        snapshot: expect.objectContaining({ statusMessage: "已恢复" }),
      }),
    );
    expect(mocks.updateRuntimeStatusFromSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ statusMessage: "已恢复" }),
    );
    expect(mocks.getChatSnapshot).not.toHaveBeenCalled();
  });

  it.each([false, true])("resumes with the current device mobile preference (%s)", async (enabled) => {
    mocks.getAppConfig.mockResolvedValue(validAppConfig());
    setMobileAccessPreference(!enabled);
    renderPage();
    await screen.findByRole("heading", { name: "AI 服务设置" });

    // A toolbar change must also reach a settings page that is already mounted.
    act(() => setMobileAccessPreference(enabled));
    fireEvent.click(screen.getByRole("button", { name: "加载上次聊天并启动" }));

    await waitFor(() =>
      expect(mocks.resumeLastChat).toHaveBeenCalledWith(
        { onTaskUpdate: expect.any(Function) },
        { enableMobileAccess: enabled },
      ),
    );
  });

  it("does not open chat when resume reports a missing runtime dependency", async () => {
    mocks.getAppConfig.mockResolvedValue(validAppConfig());
    mocks.resumeLastChat.mockResolvedValue({
      dialogText: "Missing dependency: opencc",
      inputDraft: "",
      options: [],
      runtimeDependencyError: {
        moduleName: "opencc",
        packageName: "opencc-python-reimplemented",
      },
      sprites: [],
      status: "error",
    });
    vi.spyOn(window, "confirm").mockReturnValue(false);

    renderPage();

    await screen.findByRole("heading", { name: "AI 服务设置" });
    fireEvent.click(screen.getByRole("button", { name: "加载上次聊天并启动" }));

    await waitFor(() => expect(mocks.resumeLastChat).toHaveBeenCalledTimes(1));
    expect(mocks.updateRuntimeStatusFromSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ runtimeDependencyError: expect.objectContaining({ moduleName: "opencc" }) }),
    );
    expect(mocks.showChatSurface).not.toHaveBeenCalled();
    expect(mocks.installMissingRuntimeDependency).not.toHaveBeenCalled();
  });

  it("keeps a selected custom Whisper model visible and cached across later language saves", async () => {
    const config = {
      ...validAppConfig(),
      system_config: {
        ...sampleConfig.system_config,
        asr_provider: "faster_whisper",
        asr_whisper_model_size: "small",
      },
    };
    mocks.getAppConfig.mockResolvedValue(config);
    mocks.saveSystemConfig.mockImplementation(async (system) => system);

    renderPage(<ApiSettingsPage />, "en");

    await screen.findByRole("heading", { name: "API Configuration" });
    const whisperField = screen.getByText("Whisper model").closest("label");
    expect(whisperField).not.toBeNull();
    fireEvent.click(within(whisperField!).getByRole("combobox"));
    fireEvent.click(screen.getByRole("option", { name: "Custom (local path or Hugging Face id)" }));

    const customInput = await screen.findByPlaceholderText("Local folder or full model id");
    fireEvent.change(customInput, { target: { value: "owner/custom-whisper" } });
    const asrSection = whisperField!.closest("details");
    expect(asrSection).not.toBeNull();
    fireEvent.click(within(asrSection!).getByRole("button", { name: "Download/check model" }));

    await waitFor(() =>
      expect(mocks.saveSystemConfig).toHaveBeenCalledWith(
        expect.objectContaining({ asr_whisper_model_size: "owner/custom-whisper" }),
      ),
    );
    await waitFor(() =>
      expect(mocks.getModelAssetStatus).toHaveBeenCalledWith({
        assetId: "asr.faster-whisper",
        configured: true,
      }),
    );

    const languageField = screen.getByText("Interface language", { selector: ".field-row__label" }).closest("label");
    expect(languageField).not.toBeNull();
    fireEvent.click(within(languageField!).getByRole("combobox"));
    fireEvent.click(screen.getByRole("option", { name: "日本語" }));

    await waitFor(() => expect(mocks.saveSystemConfig).toHaveBeenCalledTimes(2));
    expect(mocks.saveSystemConfig.mock.calls[1]?.[0]).toEqual(
      expect.objectContaining({
        asr_whisper_model_size: "owner/custom-whisper",
        ui_language: "ja",
      }),
    );
  });

  it("shows config load errors and retries the settings query", async () => {
    mocks.getAppConfig.mockRejectedValueOnce(new Error("config boom")).mockResolvedValueOnce(validAppConfig());

    renderPage();

    expect(await screen.findByText("操作失败")).toBeInTheDocument();
    expect(screen.getByText("config boom")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));

    await waitFor(() => expect(mocks.getAppConfig).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("heading", { name: "AI 服务设置" })).toBeInTheDocument();
  });

  it("surfaces save, language, resume, and LLM operation failures", async () => {
    mocks.getAppConfig.mockResolvedValue(validAppConfig());
    mocks.saveApiConfig.mockRejectedValueOnce(new Error("save api boom"));
    mocks.saveSystemConfig.mockRejectedValueOnce(new Error("language boom"));
    mocks.resumeLastChat.mockRejectedValueOnce(new Error("resume boom"));
    mocks.fetchLlmModels.mockRejectedValueOnce(new Error("fetch boom"));
    mocks.testLlmConnection.mockRejectedValueOnce(new Error("test boom"));

    renderPage();

    await screen.findByRole("heading", { name: "AI 服务设置" });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(await screen.findByText("save api boom")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("combobox")[0]);
    fireEvent.click(screen.getByRole("option", { name: "English" }));
    expect(await screen.findByText("language boom")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "加载上次聊天并启动" }));
    const initializationDialog = await screen.findByRole("dialog", { name: "正在准备聊天" });
    expect(initializationDialog).toHaveTextContent("resume boom");
    expect(mocks.refreshRuntimeStatus).toHaveBeenCalledTimes(1);
    fireEvent.click(within(initializationDialog).getAllByRole("button", { name: "关闭" }).at(-1)!);

    fireEvent.change(screen.getByLabelText("LLM API Key"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "获取可用模型" }));
    expect(await screen.findByText("请先填写 LLM 基础地址和 API Key。")).toBeInTheDocument();
    expect(mocks.fetchLlmModels).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("LLM API Key"), { target: { value: "sk-test" } });
    fireEvent.click(screen.getByRole("button", { name: "获取可用模型" }));
    expect(await screen.findByText("fetch boom")).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText("模型 ID"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "连通检测" }));
    const missingModelDialog = await screen.findByRole("dialog", { name: "LLM 连通检测" });
    expect(missingModelDialog).toHaveTextContent("请先填写 LLM 模型 ID。");
    fireEvent.click(within(missingModelDialog).getAllByRole("button", { name: "关闭" })[1]);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "LLM 连通检测" })).not.toBeInTheDocument());

    fireEvent.change(screen.getByPlaceholderText("模型 ID"), { target: { value: "deepseek-chat" } });
    fireEvent.click(screen.getByRole("button", { name: "连通检测" }));

    expect(await screen.findByRole("dialog", { name: "LLM 连通检测" })).toHaveTextContent("test boom");
    expect(screen.getByRole("button", { name: "连通检测" })).toBeInTheDocument();
  });

  it("blocks invalid save payloads before persistence", async () => {
    mocks.getAppConfig.mockResolvedValue(validAppConfig());
    renderPage();

    await screen.findByRole("heading", { name: "AI 服务设置" });

    fireEvent.change(screen.getByLabelText("LLM API Key"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(await screen.findByText("服务商、基础地址、API Key 和模型 ID 都需要填写。")).toBeInTheDocument();
    expect(mocks.saveApiConfig).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("LLM API Key"), { target: { value: "sk-test" } });
    fireEvent.change(screen.getByLabelText("LLM API 基础网址"), { target: { value: '"https://api.example.test"' } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(await screen.findByText("LLM API 基础网址不能包含引号。")).toBeInTheDocument();
    expect(mocks.saveApiConfig).not.toHaveBeenCalled();
  });

  it("fetches LLM models and tests the selected connection", async () => {
    mocks.getAppConfig.mockResolvedValue({
      ...validAppConfig(),
      api_config: {
        ...validAppConfig().api_config,
        llm_model: { Deepseek: "" },
      },
    });
    mocks.fetchLlmModels.mockResolvedValue([{ id: "deepseek-chat", tags: ["text", "vision"] }]);
    mocks.testLlmConnection.mockResolvedValue({ message: "连接成功" });

    renderPage();

    await screen.findByRole("heading", { name: "AI 服务设置" });
    fireEvent.click(screen.getByRole("button", { name: "获取可用模型" }));

    await waitFor(() =>
      expect(mocks.fetchLlmModels).toHaveBeenCalledWith({
        apiKey: "sk-test",
        baseUrl: "https://api.deepseek.com/v1",
        provider: "Deepseek",
      }),
    );
    await waitFor(() => expect(screen.getByPlaceholderText("模型 ID")).toHaveValue("deepseek-chat"));
    expect(screen.getByText("Text")).toBeInTheDocument();
    expect(screen.getByText("Vision")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "连通检测" }));

    await waitFor(() =>
      expect(mocks.testLlmConnection).toHaveBeenCalledWith({
        apiKey: "sk-test",
        baseUrl: "https://api.deepseek.com/v1",
        model: "deepseek-chat",
        provider: "Deepseek",
      }),
    );
    expect(await screen.findByRole("dialog", { name: "LLM 连通检测" })).toHaveTextContent("连接成功");
    expect(screen.getByRole("button", { name: "已连通" })).toBeInTheDocument();
  });

  it("keeps LLM and vision selections independent while sharing provider credentials", async () => {
    mocks.getAppConfig.mockResolvedValue({
      ...validAppConfig(),
      api_config: {
        ...validAppConfig().api_config,
        llm_api_key: { ChatGPT: "sk-chat", Deepseek: "sk-deepseek" },
        llm_base_url: "https://api.openai.com/v1",
        llm_base_urls: {
          ChatGPT: "https://api.openai.com/v1",
          Deepseek: "https://deepseek-proxy.example.com/v1",
        },
        llm_model: { ChatGPT: "gpt-4o-mini" },
        llm_provider: "ChatGPT",
        vision_model: { deepseek: "deepseek-flash" },
        vision_provider: "deepseek",
      },
    });
    mocks.saveApiConfig.mockImplementation(async (config) => config);
    mocks.saveSystemConfig.mockImplementation(async (config) => config);

    renderPage();

    await screen.findByRole("heading", { name: "AI 服务设置" });
    expect(screen.getByLabelText("LLM API Key")).toHaveValue("sk-chat");
    expect(screen.getByLabelText("服务商 API Key")).toHaveValue("sk-deepseek");
    expect(screen.getByDisplayValue("https://deepseek-proxy.example.com/v1")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("服务商 API Key"), { target: { value: "sk-shared-new" } });
    fireEvent.change(screen.getByDisplayValue("https://deepseek-proxy.example.com/v1"), {
      target: { value: "https://deepseek-new.example.com/v1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(mocks.saveApiConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          llm_api_key: expect.objectContaining({ ChatGPT: "sk-chat", Deepseek: "sk-shared-new" }),
          llm_base_url: "https://api.openai.com/v1",
          llm_base_urls: expect.objectContaining({
            ChatGPT: "https://api.openai.com/v1",
            Deepseek: "https://deepseek-new.example.com/v1",
          }),
          llm_provider: "ChatGPT",
          vision_provider: "deepseek",
        }),
      ),
    );
  });

  it("follows LLM changes in automatic vision mode without creating a separate model override", async () => {
    const config = validAppConfig();
    mocks.getAppConfig.mockResolvedValue({
      ...config,
      api_config: {
        ...config.api_config,
        vision_provider: "auto",
        vision_model: {},
        llm_api_key: { Deepseek: "deep-key", ChatGPT: "chat-key" },
        llm_model: { Deepseek: "deep-current", ChatGPT: "chat-current" },
      },
    });
    renderPage();
    await screen.findByRole("heading", { name: "AI 服务设置" });
    expect(screen.getByText(/当前跟随 Deepseek，视觉模型：deep-current/)).toBeInTheDocument();
    fireEvent.change(screen.getByDisplayValue("Deepseek"), { target: { value: "ChatGPT" } });
    expect(screen.getByText(/当前跟随 ChatGPT，视觉模型：chat-current/)).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "视觉适配器" })).toHaveTextContent("跟随 LLM（默认）");
    mocks.saveApiConfig.mockImplementation(async (api) => api);
    mocks.saveSystemConfig.mockImplementation(async (system) => system);
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(mocks.saveApiConfig).toHaveBeenCalledWith(
        expect.objectContaining({ vision_provider: "auto", vision_model: {} }),
      ),
    );
  });

  it("preserves migration provenance and a newly explicit legacy model when saving", async () => {
    const config = validAppConfig();
    mocks.getAppConfig.mockResolvedValue({
      ...config,
      api_config: {
        ...config.api_config,
        vision_provider: "auto",
        vision_config_version: 1,
        vision_model: { deepseek: "deepseek-flash" },
        llm_model: { Deepseek: "current-model" },
      },
    });
    renderPage();
    await screen.findByRole("heading", { name: "AI 服务设置" });
    expect(screen.getByText(/当前跟随 Deepseek，视觉模型：deepseek-flash/)).toBeInTheDocument();
    mocks.saveApiConfig.mockImplementation(async (api) => api);
    mocks.saveSystemConfig.mockImplementation(async (system) => system);
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(mocks.saveApiConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          vision_config_version: 1,
          vision_model: { deepseek: "deepseek-flash" },
        }),
      ),
    );
  });

  it("downloads a TTS bundle and writes the returned provider path into the draft", async () => {
    mocks.getAppConfig.mockResolvedValue(validAppConfig());
    mocks.getTtsBundleRecommendation.mockResolvedValue({
      gpus: [{ device: "RTX 5090", vendor: "NVIDIA", vram_gb: 32 }],
      kind: "gptso50",
      platform: "Windows 11",
    });
    mocks.downloadTtsBundle.mockImplementation(async (_input, options) => {
      options?.onTaskUpdate?.({
        createdAt: 1,
        id: "tts-task",
        kind: "tts-bundle",
        logs: ["download ok"],
        message: "done",
        phase: "completed",
        progress: 1,
        result: { path: "D:/tts/GPT-SoVITS", provider: "gpt-sovits" },
        status: "succeeded",
        title: "download",
        updatedAt: 2,
      });
      return { path: "D:/tts/GPT-SoVITS", provider: "gpt-sovits" };
    });

    renderPage();

    await screen.findByRole("heading", { name: "AI 服务设置" });
    fireEvent.click(screen.getByRole("radio", { name: /本地 \/ 自建服务/ }));
    fireEvent.click(screen.getByRole("button", { name: "选择整合包" }));

    const dialog = await screen.findByRole("dialog", { name: "下载 TTS 整合包" });
    await waitFor(() => {
      expect(dialog).toHaveTextContent("NVIDIA RTX 5090 / 32 GB");
      expect(dialog).toHaveTextContent("50 系显卡 GPT-SoVITS v2pro");
    });

    fireEvent.click(screen.getByRole("button", { name: "开始下载" }));

    await waitFor(() => expect(mocks.downloadTtsBundle).toHaveBeenCalledWith({ kind: "gptso50" }, expect.any(Object)));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "下载 TTS 整合包" })).not.toBeInTheDocument());
    expect(await screen.findByLabelText("GPT-SoVITS 服务启动路径")).toHaveValue("D:/tts/GPT-SoVITS");
  });

  it("shows TTS bundle failures with manual archive guidance", async () => {
    mocks.getAppConfig.mockResolvedValue(validAppConfig());
    mocks.downloadTtsBundle.mockRejectedValue(new Error("download: 404; archive saved at /tmp/tts.zip"));

    renderPage();

    await screen.findByRole("heading", { name: "AI 服务设置" });
    fireEvent.click(screen.getByRole("radio", { name: /本地 \/ 自建服务/ }));
    fireEvent.click(screen.getByRole("button", { name: "选择整合包" }));
    fireEvent.click(await screen.findByRole("button", { name: "开始下载" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("下载失败：404");
    expect(screen.getByRole("alert")).toHaveTextContent("已保留压缩包，可手动解压：/tmp/tts.zip");
  });

  it("cancels a running TTS bundle download task", async () => {
    mocks.getAppConfig.mockResolvedValue(validAppConfig());
    mocks.downloadTtsBundle.mockImplementation(
      (_input, options) =>
        new Promise(() => {
          options?.onTaskUpdate?.({
            createdAt: 1,
            id: "tts-task",
            kind: "tts-bundle",
            logs: ["downloading"],
            message: "running",
            phase: "download",
            progress: 0.5,
            result: null,
            status: "running",
            title: "download",
            updatedAt: 2,
          });
        }),
    );
    mocks.cancelTtsBundleDownload.mockResolvedValue({
      createdAt: 1,
      id: "tts-task",
      kind: "tts-bundle",
      logs: ["cancelled"],
      message: "cancelled",
      phase: "cancelled",
      progress: null,
      result: null,
      status: "cancelled",
      title: "download",
      updatedAt: 3,
    });

    renderPage();

    await screen.findByRole("heading", { name: "AI 服务设置" });
    fireEvent.click(screen.getByRole("radio", { name: /本地 \/ 自建服务/ }));
    fireEvent.click(screen.getByRole("button", { name: "选择整合包" }));
    fireEvent.click(await screen.findByRole("button", { name: "开始下载" }));

    const cancelButton = await screen.findByRole("button", { name: "取消下载" });
    fireEvent.click(cancelButton);

    await waitFor(() => expect(mocks.cancelTtsBundleDownload).toHaveBeenCalledWith("tts-task"));
  });

  it("checks Q4 GGUF and local OCR by default in perception settings", async () => {
    mocks.getAppConfig.mockResolvedValue(validAppConfig());
    renderPage();

    await screen.findByRole("heading", { name: "AI 服务设置" });
    fireEvent.click(screen.getByText("实时感知与游戏反应", { selector: "summary" }));
    fireEvent.click(screen.getByText("高级设置").closest("summary")!);

    expect(screen.getByRole("checkbox", { name: "使用 Q4 GGUF" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "本地 OCR" })).toBeChecked();
  });

  it("leaves expressions and bubbles off by default and says who reacts to the screen", async () => {
    mocks.getAppConfig.mockResolvedValue(validAppConfig());
    renderPage();

    await screen.findByRole("heading", { name: "AI 服务设置" });
    fireEvent.click(screen.getByText("实时感知与游戏反应", { selector: "summary" }));

    const reflexSwitch = screen.getByRole("checkbox", { name: "表情与气泡" });
    expect(reflexSwitch).not.toBeChecked();
    expect(reflexSwitch).toHaveAccessibleDescription(/关闭后屏幕反应统一由角色本人说/);
  });

  it("translates structured PlatformRequestError codes in save error toasts", async () => {
    mocks.getAppConfig.mockResolvedValue(validAppConfig());
    mocks.saveApiConfig.mockRejectedValueOnce(new PlatformRequestError("fallback", 400, "t2i_cloud_api_key_required"));

    renderPage(<ApiSettingsPage />, "ja");

    await screen.findByRole("heading", { name: "API 設定" });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(
      await screen.findByText("クラウド画像生成には API キー（または対応する LLM の API キー）が必要です。"),
    ).toBeInTheDocument();
  });
});
