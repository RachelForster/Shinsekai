import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TemplateEditorPage } from "../../../features/template-editor/TemplateEditorPage";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { sampleConfig } from "../../../shared/platform/sampleData";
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
  listPluginPageSections: vi.fn(),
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
  getMemoryStatus: () => mocks.getMemoryStatus(),
  saveSystemConfig: () => mocks.saveSystemConfig(),
}));

vi.mock("../../../entities/template/repository", () => ({
  dialogFormatsQueryKey: ["templates", "dialog-formats"],
  generateTemplate: (input: unknown) => mocks.generateTemplate(input),
  getTemplateSession: () => mocks.getTemplateSession(),
  getUserPromptPresets: () => mocks.getUserPromptPresets(),
  listDialogFormats: () =>
    Promise.resolve([
      { builtin: true, id: "xml_v1", label: "XML / HTML Tags" },
      { builtin: true, id: "json_v1", label: "Legacy JSON" },
    ]),
  listTemplates: () => mocks.listTemplates(),
  saveTemplate: vi.fn(),
  saveTemplateSession: (session: unknown) => mocks.saveTemplateSession(session),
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
    listPluginPageSections: () => mocks.listPluginPageSections(),
    listPluginSessionBehaviors: () => mocks.listPluginSessionBehaviors(),
    listPluginSlotContributions: () => Promise.resolve([]),
    pluginSessionBehaviorsQueryKey: ["plugins", "session-behaviors"],
  };
});

vi.mock("../../../shared/desktop/chatWindow", () => ({
  showChatSurface: (...args: unknown[]) => mocks.showChatSurface(...args),
}));

vi.mock("../../../features/chat-workspace/ConversationLibrary", () => ({
  ConversationLibrary: () => <h1>Chats</h1>,
}));

const queryClients = new Set<QueryClient>();

function renderComposedEditor(props: Parameters<typeof TemplateEditorPage>[0]) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  queryClients.add(client);
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <I18nProvider language="en">
          <TemplateEditorPage {...props} />
        </I18nProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("TemplateEditorPage SessionSetup mode=composed", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.ensureCharacterBriefs.mockResolvedValue({ characters: [], generatedNames: [] });
    mocks.getUserPromptPresets.mockResolvedValue({ groups: [], presets: [] });
    mocks.saveSystemConfig.mockResolvedValue(structuredClone(sampleConfig.system_config));
    mocks.listTemplates.mockResolvedValue([
      {
        content: "Morning scene\n\nSystem rules",
        id: "opening",
        name: "Opening",
        outputFormat: "json_v1",
        path: "/templates/opening.txt",
        scenario: "Morning scene",
        system: "System rules",
        updatedAt: "now",
      },
    ]);
    mocks.getTemplateSession.mockResolvedValue(null);
    mocks.getAppConfig.mockResolvedValue(structuredClone(sampleConfig));
    mocks.getMemoryStatus.mockResolvedValue({ modelCached: true, status: "ready" });
    mocks.listCharacters.mockResolvedValue([
      { color: "#66ccff", name: "Kirigiri" },
      { color: "#ff9966", name: "Naegi" },
      { color: "#cc88ff", name: "Nanami" },
      { color: "#99cc66", name: "Komaeda" },
      { color: "#ffcc66", name: "Hinata" },
    ]);
    mocks.listBackgrounds.mockResolvedValue([{ name: "透明场景" }, { name: "Courtroom" }]);
    mocks.listEffects.mockResolvedValue([]);
    mocks.listPluginPageSections.mockResolvedValue([]);
    mocks.saveTemplateSession.mockImplementation(async (session) => session);
    mocks.launchChat.mockResolvedValue({ dialogText: "launched" });
    mocks.getChatSnapshot.mockResolvedValue({
      dialogText: "",
      inputDraft: "",
      options: [],
      sprites: [],
      status: "idle",
    });
    mocks.showChatSurface.mockResolvedValue(undefined);
    mocks.listPluginSessionBehaviors.mockResolvedValue([
      {
        behaviorId: "werewolf",
        defaultConfig: { preset: "6p" },
        description: "Werewolf host",
        name: "Werewolf",
        pluginId: "demo.werewolf",
        setup: {
          blocks: [
            { blockId: "behavior-config", order: 10 },
            {
              blockId: "characters",
              i18n: { en: { title: "Trial Cast" } },
              order: 20,
              title: "角色",
            },
            { blockId: "output-format", order: 30 },
            {
              blockId: "user-prompt",
              i18n: { en: { placeholder: "Describe custom house rules", title: "House Rules" } },
              order: 40,
            },
          ],
          characterConstraints: {
            allowPlayerCharacter: false,
            maxCount: 6,
            minCount: 2,
          },
          configI18n: {
            en: {
              groups: {
                rules: {
                  fields: {
                    preset: {
                      label: "Match Preset",
                      options: { "6p": "6 Players", "9p": "9 Players" },
                    },
                  },
                  title: "Werewolf Rules",
                },
              },
            },
          },
          configSchema: [
            {
              fields: [
                {
                  key: "preset",
                  label: "版型",
                  options: [
                    { label: "6人局", value: "6p" },
                    { label: "9人局", value: "9p" },
                  ],
                  type: "select",
                },
              ],
              id: "rules",
              title: "规则",
            },
          ],
          defaults: {
            background: "Courtroom",
            memoryMode: "isolated",
            outputFormat: "xml_v1",
            useCg: false,
          },
          mode: "composed",
          showSidebar: false,
          showTemplateHeader: false,
        },
      },
    ]);
  });

  afterEach(async () => {
    await act(async () => {
      cleanup();
      for (const client of queryClients) client.clear();
      queryClients.clear();
    });
  });

  it("renders trimmed single-column setup blocks, enforces constraints, and binds behaviorConfig + format directly", async () => {
    const { container } = renderComposedEditor({
      conversationTitle: "Class Trial 1",
      createOnly: true,
      initialBehaviorId: "werewolf",
    });

    await screen.findByText("Trial Cast");
    expect(container.querySelector(".template-page__topbar")).toBeNull();
    expect(container.querySelector(".template-options-panel")).toBeNull();
    expect(container.querySelector(".template-workbench")).toHaveClass("template-workbench--single");
    expect(container.querySelector('[data-section="system-prompt"]')).toBeNull();
    expect(container.querySelector('[data-section="preset-prompts"]')).toBeNull();

    const presetSelect = screen.getByRole("combobox", { name: "Match Preset" });
    fireEvent.click(presetSelect);
    fireEvent.click(await screen.findByRole("option", { name: "9 Players" }));

    const outputSelect = screen.getByRole("combobox", { name: "Output format" });
    await waitFor(() => expect(outputSelect).toHaveTextContent("XML / HTML Tags"));
    fireEvent.click(outputSelect);
    fireEvent.click(await screen.findByRole("option", { name: "Legacy JSON" }));

    const premiseBox = screen.getByPlaceholderText("Describe custom house rules");
    fireEvent.change(premiseBox, { target: { value: "No revealing night roles early." } });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Create and start" }));
    });
    expect(await screen.findByText("This mode requires at least 2 characters")).toBeVisible();
    expect(mocks.launchChat).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Edit characters" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Kirigiri" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Naegi" }));
    expect(within(dialog).queryByText("Player character")).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Create and start" }));
    });

    await waitFor(() =>
      expect(mocks.launchChat).toHaveBeenCalledWith(
        expect.objectContaining({
          backgroundName: "Courtroom",
          behaviorConfig: { preset: "9p" },
          behaviorId: "werewolf",
          characters: ["Kirigiri", "Naegi"],
          editorSession: expect.objectContaining({
            behaviorConfig: { preset: "9p" },
            scenario: "No revealing night roles early.",
          }),
          memoryMode: "isolated",
          outputFormat: "json_v1",
          scenario: "No revealing night roles early.",
          useCg: false,
        }),
      ),
    );
    expect(mocks.generateTemplate).not.toHaveBeenCalled();
  });
});
