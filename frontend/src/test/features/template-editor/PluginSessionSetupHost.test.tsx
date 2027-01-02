import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PluginSessionSetupHost } from "../../../features/template-editor/PluginSessionSetupHost";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { sampleConfig } from "../../../shared/platform/sampleData";
import type { PluginSessionBehaviorContribution } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

const mocks = vi.hoisted(() => ({
  ensureCharacterBriefs: vi.fn(),
  generateTemplate: vi.fn(),
  getAppConfig: vi.fn(),
  getChatSnapshot: vi.fn(),
  getConversationSession: vi.fn(),
  getMemoryStatus: vi.fn(),
  getTemplateSession: vi.fn(),
  getUserPromptPresets: vi.fn(),
  launchChat: vi.fn(),
  listBackgrounds: vi.fn(),
  listCharacters: vi.fn(),
  listEffects: vi.fn(),
  listPluginSessionBehaviors: vi.fn(),
  listTemplates: vi.fn(),
  saveSystemConfig: vi.fn(),
  saveTemplateSession: vi.fn(),
  showChatSurface: vi.fn(),
  updateRuntimeStatusFromSnapshot: vi.fn(),
}));

vi.mock("../../../entities/background/repository", () => ({
  backgroundsQueryKey: ["backgrounds"],
  listBackgrounds: () => mocks.listBackgrounds(),
}));

vi.mock("../../../entities/character/repository", () => ({
  charactersQueryKey: ["characters"],
  ensureCharacterBriefs: () => mocks.ensureCharacterBriefs(),
  listCharacters: () => mocks.listCharacters(),
  saveCharacter: vi.fn(),
  uploadCharacterSprites: vi.fn(),
}));

vi.mock("../../../entities/chat/repository", () => ({
  chatQueryKey: ["chat"],
  conversationsQueryKey: ["chat", "conversations"],
  getChatSnapshot: () => mocks.getChatSnapshot(),
  getConversationSession: () => mocks.getConversationSession(),
  installMissingRuntimeDependency: vi.fn(),
  launchChat: (input: unknown) => mocks.launchChat(input),
  reconfigureConversation: vi.fn(),
}));

vi.mock("../../../features/chat-startup/useChatLaunchGuard", () => ({
  useChatLaunchGuard: () => ({
    refreshRuntimeStatus: vi.fn(),
    runtimeLaunchDisabled: false,
    updateRuntimeStatusFromSnapshot: mocks.updateRuntimeStatusFromSnapshot,
  }),
}));

vi.mock("../../../entities/config/repository", () => ({
  configQueryKey: ["config"],
  getAppConfig: () => mocks.getAppConfig(),
  getMemoryStatus: (options: unknown) => mocks.getMemoryStatus(options),
  saveSystemConfig: () => mocks.saveSystemConfig(),
}));

vi.mock("../../../entities/template/repository", () => ({
  dialogFormatsQueryKey: ["templates", "dialog-formats"],
  generateTemplate: (input: unknown) => mocks.generateTemplate(input),
  getTemplateSession: () => mocks.getTemplateSession(),
  getUserPromptPresets: () => mocks.getUserPromptPresets(),
  listDialogFormats: () => Promise.resolve([{ builtin: true, id: "xml_v1", label: "XML / HTML Tags" }]),
  listTemplates: () => mocks.listTemplates(),
  saveTemplate: vi.fn(),
  saveTemplateSession: (session: unknown) => mocks.saveTemplateSession(session),
  saveTemplateSetupDraft: async (session: unknown) => session,
  saveUserPromptPresets: vi.fn(),
  templatesQueryKey: ["templates"],
  userPromptPresetsQueryKey: ["templates", "presets"],
}));

vi.mock("../../../entities/effect/repository", () => ({
  effectsQueryKey: ["effects"],
  listEffects: () => mocks.listEffects(),
}));

vi.mock("../../../entities/plugin/repository", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../entities/plugin/repository")>();
  return {
    ...actual,
    listPluginPageSections: () => Promise.resolve([]),
    listPluginSessionBehaviors: () => mocks.listPluginSessionBehaviors(),
    listPluginSlotContributions: () => Promise.resolve([]),
    pluginSessionBehaviorsQueryKey: ["plugins", "session-behaviors"],
  };
});

vi.mock("../../../shared/desktop/chatWindow", () => ({
  showChatSurface: (...args: unknown[]) => mocks.showChatSurface(...args),
}));

const customBehavior: PluginSessionBehaviorContribution = {
  behaviorId: "werewolf",
  defaultConfig: { preset: "6p" },
  description: "Custom werewolf lobby",
  name: "Werewolf Lobby",
  pluginId: "demo.werewolf",
  setup: {
    characterConstraints: { minCount: 2 },
    defaults: { outputFormat: "xml_v1" },
    frontendUrl: "/api/plugins/demo.werewolf/frontend/setup/?shinsekai_bridge_token=shp1.tok",
    minHeight: 620,
    mode: "custom_page",
    pageId: "setup",
    pageRegistered: true,
    showLaunchFooter: true,
  },
};

const queryClients = new Set<QueryClient>();

function renderCustomHost(behavior: PluginSessionBehaviorContribution = customBehavior) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  queryClients.add(client);
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <I18nProvider language="en">
          <PluginSessionSetupHost behavior={behavior} conversationTitle="Custom Night" createOnly />
        </I18nProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("PluginSessionSetupHost (mode=custom_page)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.ensureCharacterBriefs.mockResolvedValue({ characters: [], generatedNames: [] });
    mocks.getUserPromptPresets.mockResolvedValue({
      groups: ["Rules"],
      presets: [{ color: "#55aaff", content: "No metagaming", group: "Rules", id: "p-1", name: "Fair Play" }],
    });
    mocks.saveSystemConfig.mockResolvedValue(structuredClone(sampleConfig.system_config));
    mocks.listTemplates.mockResolvedValue([
      {
        content: "Courtroom\n\nRules",
        id: "tpl-court",
        name: "Courtroom",
        outputFormat: "json_v1",
        path: "/templates/court.txt",
        scenario: "Courtroom",
        system: "Rules",
        updatedAt: "now",
      },
    ]);
    mocks.getTemplateSession.mockResolvedValue(null);
    mocks.generateTemplate.mockImplementation(async (input: { mediaSelectionMode?: string }) => ({
      content: "",
      id: "tpl-court",
      mediaSelectionMode: input.mediaSelectionMode ?? "indexed",
      name: "Courtroom",
      path: "/templates/court.txt",
      scenario: "",
      system: input.mediaSelectionMode === "semantic" ? "Semantic plugin system" : "Indexed plugin system",
      updatedAt: "now",
    }));
    mocks.getAppConfig.mockResolvedValue(structuredClone(sampleConfig));
    mocks.getMemoryStatus.mockResolvedValue({ modelCached: true, status: "ready" });
    mocks.listCharacters.mockResolvedValue([
      { color: "#66ccff", emotion_tags: "calm", name: "Kirigiri" },
      { color: "#ff9966", emotion_tags: "hopeful", name: "Naegi" },
    ]);
    mocks.listBackgrounds.mockResolvedValue([{ name: "透明场景" }]);
    mocks.listEffects.mockResolvedValue([]);
    mocks.listPluginSessionBehaviors.mockResolvedValue([customBehavior]);
    mocks.saveTemplateSession.mockImplementation(async (session) => session);
    mocks.launchChat.mockResolvedValue({ dialogText: "Trial began" });
    mocks.getChatSnapshot.mockResolvedValue({
      dialogText: "",
      inputDraft: "",
      options: [],
      sprites: [],
      status: "idle",
    });
    mocks.showChatSurface.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await act(async () => {
      cleanup();
      for (const client of queryClients) client.clear();
      queryClients.clear();
    });
  });

  it("delivers catalog & draft, opens native pickers, and launches with overrides synchronously", async () => {
    renderCustomHost();
    const frame = (await screen.findByTitle("Werewolf Lobby")) as HTMLIFrameElement;
    expect(frame.style.minHeight).toBe("620px");

    const skeleton = screen.getByRole("status", { name: "Loading plugin page…" });
    expect(skeleton).toHaveAttribute("data-skeleton-loader", "page");
    expect(frame).toHaveClass("plugin-setup-page__frame--loading");

    const postMessage = vi.spyOn(frame.contentWindow!, "postMessage");
    fireEvent.load(frame);

    expect(screen.queryByRole("status", { name: "Loading plugin page…" })).not.toBeInTheDocument();
    expect(frame).not.toHaveClass("plugin-setup-page__frame--loading");

    await waitFor(() =>
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          __shinsekai: "plugin-setup",
          catalog: expect.objectContaining({
            characters: expect.arrayContaining([expect.objectContaining({ name: "Kirigiri", tags: "calm" })]),
            presets: expect.objectContaining({ presets: [expect.objectContaining({ id: "p-1" })] }),
            templates: [expect.objectContaining({ id: "tpl-court" })],
          }),
          type: "setup.catalog",
        }),
        window.location.origin,
      ),
    );

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            __shinsekai: "plugin-setup",
            requestId: "req-pick-chars",
            type: "setup.picker.characters",
          },
          origin: window.location.origin,
          source: frame.contentWindow,
        }),
      );
    });

    const charDialog = await screen.findByRole("dialog");
    fireEvent.click(within(charDialog).getByRole("button", { name: "Kirigiri" }));
    fireEvent.click(within(charDialog).getByRole("button", { name: "Naegi" }));
    await act(async () => {
      fireEvent.click(within(charDialog).getByRole("button", { name: "Confirm" }));
    });

    await waitFor(() =>
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          __shinsekai: "plugin-setup",
          requestId: "req-pick-chars",
          result: expect.objectContaining({
            confirmed: true,
            selectedCharacters: ["Kirigiri", "Naegi"],
          }),
          type: "setup.response",
        }),
        window.location.origin,
      ),
    );

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            __shinsekai: "plugin-setup",
            overrides: {
              baseScenario: "Plugin authored scenario",
              behaviorConfig: { preset: "9p", role: "seer" },
              selectedPresetIds: ["p-1"],
            },
            requestId: "req-launch",
            type: "setup.launch",
          },
          origin: window.location.origin,
          source: frame.contentWindow,
        }),
      );
    });

    await waitFor(() =>
      expect(mocks.launchChat).toHaveBeenCalledWith(
        expect.objectContaining({
          behaviorConfig: { preset: "9p", role: "seer" },
          behaviorId: "werewolf",
          characters: ["Kirigiri", "Naegi"],
          editorSession: expect.objectContaining({
            baseScenario: "Plugin authored scenario",
            selectedPresetIds: ["p-1"],
          }),
          outputFormat: "xml_v1",
          scenario: expect.stringContaining("No metagaming"),
        }),
      ),
    );
    await waitFor(() =>
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          __shinsekai: "plugin-setup",
          requestId: "req-launch",
          result: expect.objectContaining({ ok: true }),
          type: "setup.response",
        }),
        window.location.origin,
      ),
    );
  });

  it("takes no choice until the last options are back", async () => {
    let answer: (session: null) => void = () => undefined;
    mocks.getTemplateSession.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    renderCustomHost();
    const frame = await screen.findByTitle("Werewolf Lobby");
    expect(frame.closest("[inert]")).not.toBeNull();
    await act(async () => answer(null));
    await waitFor(() => expect(frame.closest("[inert]")).toBeNull());
  });

  it("shows empty state fallback when custom_page frontendUrl is unavailable", async () => {
    renderCustomHost({
      ...customBehavior,
      setup: { mode: "custom_page", pageId: "missing", pageRegistered: false },
    });
    expect(await screen.findByText("The custom setup page registered by this plugin is unavailable.")).toBeVisible();
  });

  it("prompts for smart sprite matching when custom_page setup.launch exceeds 30 sprites", async () => {
    mocks.listCharacters.mockResolvedValue([
      {
        color: "#66ccff",
        emotion_tags: "calm",
        name: "Kirigiri",
        sprites: Array.from({ length: 31 }, (_, i) => ({ path: `k_${i + 1}.png` })),
      },
      { color: "#ff9966", emotion_tags: "hopeful", name: "Naegi", sprites: [] },
    ]);
    renderCustomHost({
      ...customBehavior,
      setup: { ...customBehavior.setup!, showLaunchFooter: false },
    });

    const frame = (await screen.findByTitle("Werewolf Lobby")) as HTMLIFrameElement;
    const postMessage = vi.spyOn(frame.contentWindow!, "postMessage");
    fireEvent.load(frame);

    const dispatchLaunch = async (requestId: string) => {
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent("message", {
            data: {
              __shinsekai: "plugin-setup",
              overrides: {
                baseScenario: "Plugin authored scenario",
                behaviorConfig: { preset: "9p", role: "seer" },
                selectedCharacters: ["Kirigiri", "Naegi"],
                selectedPresetIds: ["p-1"],
              },
              requestId,
              type: "setup.launch",
            },
            origin: window.location.origin,
            source: frame.contentWindow,
          }),
        );
      });
    };

    await dispatchLaunch("req-cancel");
    let dialog = await screen.findByRole("dialog", { name: "Enable smart sprite matching?" });
    expect(within(dialog).getByText("Kirigiri (31 sprites)")).toBeVisible();
    expect(mocks.launchChat).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    });
    await waitFor(() =>
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          __shinsekai: "plugin-setup",
          error: expect.any(String),
          requestId: "req-cancel",
          type: "setup.response",
        }),
        window.location.origin,
      ),
    );
    expect(mocks.launchChat).not.toHaveBeenCalled();

    await dispatchLaunch("req-indexed");
    dialog = await screen.findByRole("dialog", { name: "Enable smart sprite matching?" });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Continue with indexed sprites" }));
    });
    await waitFor(() =>
      expect(mocks.launchChat).toHaveBeenCalledWith(expect.objectContaining({ mediaSelectionMode: "indexed" })),
    );
    await waitFor(() =>
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          __shinsekai: "plugin-setup",
          requestId: "req-indexed",
          result: expect.objectContaining({ ok: true }),
          type: "setup.response",
        }),
        window.location.origin,
      ),
    );

    await dispatchLaunch("req-semantic");
    dialog = await screen.findByRole("dialog", { name: "Enable smart sprite matching?" });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Enable & start" }));
    });
    await waitFor(() => expect(mocks.getMemoryStatus).toHaveBeenCalledWith({ startLoading: true }));
    await waitFor(() =>
      expect(mocks.generateTemplate).toHaveBeenCalledWith(expect.objectContaining({ mediaSelectionMode: "semantic" })),
    );
    await waitFor(() =>
      expect(mocks.launchChat).toHaveBeenCalledWith(
        expect.objectContaining({ mediaSelectionMode: "semantic", system: "Semantic plugin system" }),
      ),
    );
    await waitFor(() =>
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          __shinsekai: "plugin-setup",
          requestId: "req-semantic",
          result: expect.objectContaining({ ok: true }),
          type: "setup.response",
        }),
        window.location.origin,
      ),
    );
  });
});
