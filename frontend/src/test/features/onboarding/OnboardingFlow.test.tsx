import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { OnboardingPage } from "../../../features/onboarding/OnboardingPage";
import { BackgroundSetupPanel } from "../../../features/onboarding/steps/BackgroundSetupPanel";
import { CharacterSetupPanel } from "../../../features/onboarding/steps/CharacterSetupPanel";
import { CompletionSetupPanel } from "../../../features/onboarding/steps/CompletionSetupPanel";
import { PluginSetupPanel } from "../../../features/onboarding/steps/PluginSetupPanel";
import { AppStateProvider, useAppState } from "../../../shared/app-state/AppState";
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
  importBackgrounds: vi.fn(),
  importCharacters: vi.fn(),
  installMissingRuntimeDependency: vi.fn(),
  installPlugin: vi.fn(),
  isTauriDesktop: vi.fn(),
  listBackgrounds: vi.fn(),
  listCharacters: vi.fn(),
  listPluginCatalog: vi.fn(),
  listPlugins: vi.fn(),
  openExternal: vi.fn(),
  reloadPluginService: vi.fn(),
  saveApiConfig: vi.fn(),
  saveSystemConfig: vi.fn(),
  testLlmConnection: vi.fn(),
  writeDesktopRestartDebugLog: vi.fn(),
}));

vi.mock("../../../entities/config/repository", () => ({
  cancelTtsBundleDownload: (...args: unknown[]) => mocks.cancelTtsBundleDownload(...args),
  configQueryKey: ["config"],
  downloadTtsBundle: (...args: unknown[]) => mocks.downloadTtsBundle(...args),
  fetchLlmModels: (...args: unknown[]) => mocks.fetchLlmModels(...args),
  getAppConfig: () => mocks.getAppConfig(),
  getTtsBundleRecommendation: (...args: unknown[]) => mocks.getTtsBundleRecommendation(...args),
  saveApiConfig: (...args: unknown[]) => mocks.saveApiConfig(...args),
  saveSystemConfig: (...args: unknown[]) => mocks.saveSystemConfig(...args),
  testLlmConnection: (...args: unknown[]) => mocks.testLlmConnection(...args),
  ttsBundleRecommendationQueryKey: ["tts", "bundleRecommendation"],
}));

vi.mock("../../../entities/chat/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/chat/repository")>()),
  installMissingRuntimeDependency: (...args: unknown[]) => mocks.installMissingRuntimeDependency(...args),
}));

vi.mock("../../../entities/plugin/repository", () => ({
  installPlugin: (...args: unknown[]) => mocks.installPlugin(...args),
  listPluginCatalog: () => mocks.listPluginCatalog(),
  listPlugins: () => mocks.listPlugins(),
  pluginCatalogQueryKey: ["plugins", "catalog"],
  pluginsQueryKey: ["plugins"],
}));

vi.mock("../../../entities/files/repository", () => ({
  openExternal: (url: string) => mocks.openExternal(url),
}));

vi.mock("../../../entities/character/repository", () => ({
  charactersQueryKey: ["characters"],
  importCharacters: (files: File[]) => mocks.importCharacters(files),
  listCharacters: () => mocks.listCharacters(),
}));

vi.mock("../../../entities/background/repository", () => ({
  backgroundsQueryKey: ["backgrounds"],
  importBackgrounds: (files: File[]) => mocks.importBackgrounds(files),
  listBackgrounds: () => mocks.listBackgrounds(),
}));

vi.mock("../../../shared/desktop/desktopApi", () => ({
  desktopRestartErrorMessage: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  isDesktopBridgeConnectionError: () => false,
  isTauriDesktop: () => mocks.isTauriDesktop(),
  writeDesktopRestartDebugLog: (...args: unknown[]) => mocks.writeDesktopRestartDebugLog(...args),
}));

vi.mock("../../../features/plugin-manager/pluginReload", () => ({
  reloadPluginService: () => mocks.reloadPluginService(),
}));

const heartbeatCatalogItem = {
  author: "Hard-to-tell",
  description: "Heartbeat companion for idle chat and study supervision",
  displayName: "心跳陪伴 Heartbeat Companion",
  downloaded: false,
  entry: "plugins.shinsekai_heartbeat.plugin:HeartbeatCompanionPlugin",
  id: "shinsekai_heartbeat",
  installed: false,
  name: "shinsekai_heartbeat",
  repo: "Hard-to-tell/shinsekai-heartbeat",
  tags: ["心跳陪伴", "学习监督"],
};

const browserCatalogItem = {
  author: "Preview",
  description: "playwright browser control",
  downloaded: false,
  entry: "browser.plugin:BrowserPlugin",
  id: "browser-plugin",
  installed: false,
  name: "Browser Plugin",
  repo: "example/browser",
  tags: ["playwright", "browser"],
};

const installedHeartbeat = {
  author: "Preview",
  description: "Installed plugin",
  directory: "plugins/shinsekai_heartbeat",
  enabled: true,
  entry: "plugins.shinsekai_heartbeat.plugin:HeartbeatCompanionPlugin",
  id: "shinsekai_heartbeat",
  loaded: true,
  permissions: ["settings"],
  settingsPages: ["Plugin settings"] as string[],
  slots: ["settings-extension" as const],
  title: "Heartbeat Companion",
  toolsTabs: [] as string[],
  version: "1.0.0",
};

const installedBrowser = {
  ...installedHeartbeat,
  directory: "plugins/browser",
  entry: "browser.plugin:BrowserPlugin",
  id: "browser-plugin",
  settingsPages: [] as string[],
  title: "Browser Plugin",
  toolsTabs: ["Browser tools"] as string[],
};

const selfPersonaCharacter = {
  avatar_type: "static",
  character_setting: "",
  color: "#d4788e",
  id: "__self__",
  is_builtin: true,
  name: "自设",
  sprite_prefix: "__self__",
  sprites: [],
  undeletable: true,
};

function DynamicI18nBridge({ children }: { children: React.ReactNode }) {
  const { state } = useAppState();
  return <I18nProvider language={state.language}>{children}</I18nProvider>;
}

function renderWithProviders(
  children: React.ReactNode,
  initialPath = "/onboarding",
  initialLanguage: "en" | "zh_CN" = "en",
) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });
  const content =
    initialLanguage === "en" ? (
      <I18nProvider language="en">
        <MemoryRouter initialEntries={[initialPath]}>{children}</MemoryRouter>
      </I18nProvider>
    ) : (
      <AppStateProvider>
        <DynamicI18nBridge>
          <MemoryRouter initialEntries={[initialPath]}>{children}</MemoryRouter>
        </DynamicI18nBridge>
      </AppStateProvider>
    );

  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>{content}</ToastProvider>
    </QueryClientProvider>,
  );
}

describe("onboarding flow", () => {
  afterEach(() => vi.unstubAllGlobals());

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.getAppConfig.mockResolvedValue(structuredClone(sampleConfig));
    mocks.getTtsBundleRecommendation.mockResolvedValue({ gpus: [], kind: "gptso", platform: "Preview" });
    mocks.fetchLlmModels.mockResolvedValue([]);
    mocks.testLlmConnection.mockResolvedValue(undefined);
    mocks.saveApiConfig.mockImplementation(async (input) => input);
    mocks.saveSystemConfig.mockImplementation(async (input) => input);
    mocks.downloadTtsBundle.mockResolvedValue({ path: "/tmp/gpt-sovits", provider: "gpt-sovits" });
    mocks.listPluginCatalog.mockResolvedValue([heartbeatCatalogItem, browserCatalogItem]);
    mocks.listPlugins.mockResolvedValue([]);
    mocks.installMissingRuntimeDependency.mockImplementation(async (_input, options) => {
      options?.onTaskUpdate?.({ message: "dependency", phase: "completed", progress: 1, status: "succeeded" });
      return { message: "installed", moduleName: "playwright", packageName: "playwright", pipCode: 0, pipOutput: "" };
    });
    mocks.installPlugin.mockImplementation(async (source, options) => {
      options?.onTaskUpdate?.({ message: "plugin", phase: "completed", progress: 1, status: "succeeded" });
      if (String(source).includes("browser")) {
        return installedBrowser;
      }
      return installedHeartbeat;
    });
    mocks.isTauriDesktop.mockReturnValue(false);
    mocks.reloadPluginService.mockResolvedValue(undefined);
    mocks.listCharacters.mockResolvedValue([selfPersonaCharacter]);
    mocks.listBackgrounds.mockResolvedValue([]);
    mocks.importCharacters.mockResolvedValue([{ name: "Imported Nanami" }]);
    mocks.importBackgrounds.mockResolvedValue([{ name: "Imported Room" }]);
  });

  it("guards the AI and character steps, and marks the guide as seen when leaving for the home page", async () => {
    renderWithProviders(
      <Routes>
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/settings/templates" element={<div>Chat workspace destination</div>} />
      </Routes>,
    );

    expect(await screen.findByRole("heading", { name: "Start talking in three steps" })).toBeInTheDocument();
    const stepNavigation = screen.getByRole("navigation", { name: "Start talking in three steps" });
    expect(within(stepNavigation).getAllByRole("button")).toHaveLength(3);
    expect(within(stepNavigation).queryByText("Required")).toBeNull();

    // Step 1 -> Step 2 warns when LLM is unconfigured
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    const apiDialog = await screen.findByRole("dialog", { name: "Confirm" });
    expect(apiDialog).toHaveTextContent("LLM connection is not saved yet");
    fireEvent.click(within(apiDialog).getByRole("button", { name: "Confirm" }));

    // Step 2 filters out built-in __self__ persona: no one to pick, and warns when 0 AI characters exist
    expect(await screen.findByRole("heading", { name: "Bring in your first character" })).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    const charDialog = await screen.findByRole("dialog", { name: "Confirm" });
    expect(charDialog).toHaveTextContent("You have no characters yet");
    fireEvent.click(within(charDialog).getByRole("button", { name: "Confirm" }));

    // Step 3 names what is missing and leads there
    expect(await screen.findByRole("heading", { name: "No characters yet" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "First message" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Find a character" }));
    expect(await screen.findByRole("heading", { name: "Bring in your first character" })).toBeInTheDocument();
    expect(localStorage.getItem("shinsekai-onboarding-seen")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Say hello" }));
    fireEvent.click(await screen.findByRole("button", { name: "Not now, go to the home page" }));
    expect(await screen.findByText("Chat workspace destination")).toBeInTheDocument();
    expect(localStorage.getItem("shinsekai-onboarding-seen")).toBe("true");
  });

  it("walks a phone through all five steps, with a list of what is missing at the end", async () => {
    stubViewport(true);
    renderWithProviders(
      <Routes>
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/settings/templates" element={<div>Chat workspace destination</div>} />
      </Routes>,
    );
    const next = () => fireEvent.click(screen.getByRole("button", { name: "Next" }));
    const confirm = async (warning: string) => {
      const dialog = await screen.findByRole("dialog", { name: "Confirm" });
      expect(dialog).toHaveTextContent(warning);
      fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    };

    expect(await screen.findByRole("heading", { name: "Connect an AI service" })).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "5");
    next();
    await confirm("LLM connection is not saved yet");

    // Step 2 (optional) advances directly without confirmation modal
    expect(await screen.findByRole("heading", { name: "Common plugins" })).toBeInTheDocument();
    expect(screen.queryByText(/Doki Chat/i)).not.toBeInTheDocument();
    next();
    expect(screen.queryByRole("dialog", { name: "Confirm" })).not.toBeInTheDocument();

    // Step 3 filters out built-in __self__ persona: not marked Done and warns when 0 AI characters exist
    expect(await screen.findByRole("heading", { name: "Add a character" })).toBeInTheDocument();
    expect(screen.queryByText("Done")).not.toBeInTheDocument();
    expect(screen.getByText("No AI characters yet.")).toBeInTheDocument();
    next();
    await confirm("You have no characters yet");

    // Step 4 (optional) advances directly to Step 5
    expect(await screen.findByRole("heading", { name: "Add a background" })).toBeInTheDocument();
    next();

    // Step 5 shows an accurate list of what is missing, and an item leads to its step and back
    expect(await screen.findByText("2 left before you can chat")).toBeInTheDocument();
    expect(screen.getByText("LLM connection not configured yet")).toBeInTheDocument();
    expect(screen.getByText("No AI characters yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Connect an AI service/ }));
    expect(await screen.findByRole("heading", { name: "Connect an AI service" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back to the list" }));
    await confirm("LLM connection is not saved yet");

    fireEvent.click(await screen.findByRole("button", { name: "Start chatting" }));
    expect(await screen.findByText("Chat workspace destination")).toBeInTheDocument();
    expect(localStorage.getItem("shinsekai-onboarding-seen")).toBe("true");
  });

  it("derives real persisted readiness when LLM and AI characters exist", async () => {
    const configured = structuredClone(sampleConfig);
    configured.api_config.llm_api_key = { Deepseek: "sk-ready" };
    configured.api_config.llm_model = { Deepseek: "deepseek-chat" };
    mocks.getAppConfig.mockResolvedValue(configured);
    mocks.listCharacters.mockResolvedValue([
      selfPersonaCharacter,
      {
        ...selfPersonaCharacter,
        id: "char-nanami",
        is_builtin: false,
        name: "Nanami",
        sprite_prefix: "nanami",
        undeletable: false,
      },
      {
        ...selfPersonaCharacter,
        id: "char-alice",
        is_builtin: false,
        name: "Alice",
        sprite_prefix: "alice",
        undeletable: false,
      },
    ]);

    renderWithProviders(<OnboardingPage />);

    expect(await screen.findByText("Saved configuration: Deepseek · deepseek-chat")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.queryByRole("dialog", { name: "Confirm" })).not.toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Who do you want to talk to first?" })).toBeInTheDocument();
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(screen.getByRole("radio", { name: "Nanami" })).toBeChecked();

    // Whoever is picked here is the one the last step talks to, and the other way round.
    fireEvent.click(screen.getByRole("radio", { name: "Alice" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("heading", { name: "Say something to Alice" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "First message" })).toBeEnabled();
    fireEvent.click(screen.getByRole("radio", { name: "Nanami" }));
    expect(screen.getByRole("heading", { name: "Say something to Nanami" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(await screen.findByRole("radio", { name: "Nanami" })).toBeChecked();
  });

  it("opens plugins and backgrounds from the last step and comes back to it", async () => {
    renderWithProviders(<OnboardingPage />, "/onboarding");
    fireEvent.click(await screen.findByRole("button", { name: "Say hello" }));

    fireEvent.click(await screen.findByRole("button", { name: "Open Plugins" }));
    expect(await screen.findByRole("heading", { name: "Common plugins" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));

    fireEvent.click(await screen.findByRole("button", { name: "Open Backgrounds" }));
    expect(await screen.findByRole("heading", { name: "Backgrounds" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("heading", { name: "No characters yet" })).toBeInTheDocument();
  });

  it("flushes auto-save when clicking Next immediately after entering a complete LLM config", async () => {
    renderWithProviders(<OnboardingPage />);

    // A key pasted before a service is picked would be filed under the wrong one.
    const apiKeyInput = await screen.findByLabelText("API key");
    expect(apiKeyInput).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: /I use another service/ }));
    expect(screen.getByLabelText("API key")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Provider"), { target: { value: "Deepseek" } });
    expect(screen.getByLabelText("API key")).toBeEnabled();
    const modelInput = screen.getByRole("combobox", { name: "Model ID" });
    fireEvent.change(screen.getByLabelText("API key"), { target: { value: "sk-auto-next" } });
    fireEvent.change(modelInput, { target: { value: "deepseek-chat" } });

    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    await waitFor(() => {
      expect(mocks.saveApiConfig).toHaveBeenCalled();
    });
    expect(await screen.findByRole("heading", { name: "Bring in your first character" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Confirm" })).not.toBeInTheDocument();
  });

  it("installs Heartbeat and Browser plugins without Doki Chat and prevents re-selecting installed plugins", async () => {
    const installedList: Array<typeof installedHeartbeat> = [];
    mocks.listPlugins.mockImplementation(async () => installedList);
    mocks.installPlugin.mockImplementation(async (source, options) => {
      options?.onTaskUpdate?.({ message: "plugin", phase: "completed", progress: 1, status: "succeeded" });
      const item = String(source).includes("browser") ? installedBrowser : installedHeartbeat;
      installedList.push(item);
      return item;
    });

    renderWithProviders(<PluginSetupPanel />);

    expect(await screen.findByText("Heartbeat companion")).toBeInTheDocument();
    expect(screen.getByText("Browser plugin")).toBeInTheDocument();
    expect(screen.getByText("Installs Playwright runtime")).toBeInTheDocument();
    expect(screen.queryByText(/Doki Chat/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Install selected (2)" }));

    await waitFor(() =>
      expect(mocks.installMissingRuntimeDependency).toHaveBeenCalledWith(
        { moduleName: "playwright" },
        expect.any(Object),
      ),
    );
    await waitFor(() => expect(mocks.installPlugin).toHaveBeenCalledTimes(2));
    expect(mocks.installPlugin).toHaveBeenNthCalledWith(1, "Hard-to-tell/shinsekai-heartbeat", expect.any(Object));
    expect(mocks.installPlugin).toHaveBeenNthCalledWith(2, "example/browser", expect.any(Object));
    expect(await screen.findAllByRole("button", { name: "Configure" })).toHaveLength(2);
    expect(screen.getByText("All recommended plugins are already installed.")).toBeInTheDocument();
  });

  it("skips runtime dependency installs when browser preset is deselected", async () => {
    renderWithProviders(<PluginSetupPanel />);

    expect(await screen.findByText("Heartbeat companion")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Browser plugin/i }));
    expect(screen.getByText("1 ready to install")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Install selected (1)" }));

    await waitFor(() => expect(mocks.installPlugin).toHaveBeenCalledTimes(1));
    expect(mocks.installMissingRuntimeDependency).not.toHaveBeenCalled();
    expect(mocks.installPlugin).toHaveBeenCalledWith("Hard-to-tell/shinsekai-heartbeat", expect.any(Object));
  });

  it("imports characters and backgrounds with count feedback and opens resource links", async () => {
    const onPick = vi.fn();
    const characterView = renderWithProviders(<CharacterSetupPanel onPick={onPick} picked="" />);

    expect(await screen.findByRole("heading", { name: "Bring in your first character" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Browse the library" }));
    expect(mocks.openExternal).toHaveBeenCalled();

    const characterInput = characterView.container.querySelector<HTMLInputElement>('input[type="file"]');
    const characterFile = new File(["char"], "nanami.char");
    fireEvent.change(characterInput!, { target: { files: [characterFile] } });
    await waitFor(() => expect(mocks.importCharacters).toHaveBeenCalledWith([characterFile]));
    expect(await screen.findByText("Imported 1 character(s).")).toBeInTheDocument();
    expect(onPick).toHaveBeenCalledWith("Imported Nanami");
    characterView.unmount();

    const backgroundView = renderWithProviders(<BackgroundSetupPanel />);
    expect(await screen.findByText("No backgrounds imported yet.")).toBeInTheDocument();
    const backgroundInput = backgroundView.container.querySelector<HTMLInputElement>('input[type="file"]');
    const backgroundFile = new File(["bg"], "room.bg");
    fireEvent.change(backgroundInput!, { target: { files: [backgroundFile] } });
    await waitFor(() => expect(mocks.importBackgrounds).toHaveBeenCalledWith([backgroundFile]));
    expect(await screen.findByText("Imported 1 background(s).")).toBeInTheDocument();
  });

  it("switches language and supports skipping guide from the header", async () => {
    renderWithProviders(
      <Routes>
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/settings/templates" element={<div>Chat workspace destination</div>} />
      </Routes>,
      "/onboarding",
      "zh_CN",
    );

    expect(await screen.findByRole("heading", { name: "三步开始聊天" })).toBeInTheDocument();
    const languageCombobox = screen.getByRole("combobox", { name: "界面语言" });
    await waitFor(() => expect(languageCombobox).toBeEnabled());
    fireEvent.click(languageCombobox);
    fireEvent.click(await screen.findByRole("option", { name: "English" }));

    expect(await screen.findByRole("heading", { name: "Start talking in three steps" })).toBeInTheDocument();
    await waitFor(() => expect(mocks.saveSystemConfig).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "Skip guide" }));
    expect(await screen.findByText("Chat workspace destination")).toBeInTheDocument();
    expect(localStorage.getItem("shinsekai-onboarding-seen")).toBe("true");
  });

  it("disables language switch until config loads and keeps current language when save fails", async () => {
    let resolveConfig: (value: typeof sampleConfig) => void = () => {};
    mocks.getAppConfig.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveConfig = resolve;
      }),
    );

    renderWithProviders(<OnboardingPage />, "/onboarding", "zh_CN");

    const languageCombobox = await screen.findByRole("combobox", { name: "界面语言" });
    expect(languageCombobox).toBeDisabled();

    resolveConfig(structuredClone(sampleConfig));
    await waitFor(() => expect(languageCombobox).toBeEnabled());

    mocks.saveSystemConfig.mockRejectedValueOnce(new Error("save failed"));
    fireEvent.click(languageCombobox);
    fireEvent.click(await screen.findByRole("option", { name: "English" }));

    await waitFor(() => expect(mocks.saveSystemConfig).toHaveBeenCalled());
    expect(await screen.findByText("操作失败")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "三步开始聊天" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Start talking in three steps" })).not.toBeInTheDocument();
  });

  it("leads from the phone's closing list to each step", () => {
    stubViewport(true);
    const onJump = vi.fn();
    renderWithProviders(
      <CompletionSetupPanel
        aiCharacterNames={["Nanami"]}
        backgroundCount={1}
        installedPluginCount={1}
        llmSummary="Deepseek · deepseek-chat"
        onJumpToStep={onJump}
      />,
    );

    expect(screen.getByText("All set")).toBeInTheDocument();
    expect(screen.getByText("1 AI character(s) ready: Nanami")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Connect an AI service/ }));
    expect(onJump).toHaveBeenCalledWith("api");
  });
});
