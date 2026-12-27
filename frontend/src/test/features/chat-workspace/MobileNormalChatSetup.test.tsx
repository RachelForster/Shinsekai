import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  MobileNormalChatSetup,
  type MobileNormalChatSetupProps,
} from "../../../features/chat-workspace/MobileNormalChatSetup";
import { I18nProvider } from "../../../shared/i18n";
import { sampleConfig } from "../../../shared/platform/sampleData";
import { ToastProvider } from "../../../shared/ui";

const mocks = vi.hoisted(() => ({
  generateTemplate: vi.fn(),
  getTemplateSession: vi.fn(),
  launchChat: vi.fn(),
  listPluginPageSections: vi.fn(),
  listPluginSessionBehaviors: vi.fn(),
}));

vi.mock("../../../entities/background/repository", () => ({
  backgroundsQueryKey: ["backgrounds"],
  listBackgrounds: async () => [{ name: "Room" }],
}));
vi.mock("../../../entities/character/repository", () => ({
  charactersQueryKey: ["characters"],
  ensureCharacterBriefs: async () => ({ characters: [], generatedNames: [] }),
  listCharacters: async () => [
    { color: "#66ccff", name: "Nanami", sprites: [] },
    { color: "#ff9966", name: "Kirigiri", sprites: [] },
  ],
  saveCharacter: vi.fn(),
  uploadCharacterSprites: vi.fn(),
}));
vi.mock("../../../entities/chat/repository", () => ({
  chatQueryKey: ["chat"],
  conversationsQueryKey: ["chat", "conversations"],
  getChatSnapshot: async () => ({ dialogText: "", inputDraft: "", options: [], sprites: [], status: "idle" }),
  getConversationSession: vi.fn(),
  installMissingRuntimeDependency: vi.fn(),
  launchChat: mocks.launchChat,
  reconfigureConversation: vi.fn(),
}));
vi.mock("../../../features/chat-startup/useChatLaunchGuard", () => ({
  useChatLaunchGuard: () => ({
    refreshRuntimeStatus: vi.fn(),
    runtimeLaunchDisabled: false,
    updateRuntimeStatusFromSnapshot: vi.fn(),
  }),
}));
vi.mock("../../../entities/config/repository", () => ({
  configQueryKey: ["config"],
  getAppConfig: async () => structuredClone(sampleConfig),
  getMemoryStatus: async () => ({ modelCached: true, status: "ready" }),
  saveSystemConfig: async () => structuredClone(sampleConfig.system_config),
}));
vi.mock("../../../entities/template/repository", () => ({
  dialogFormatsQueryKey: ["templates", "dialog-formats"],
  generateTemplate: mocks.generateTemplate,
  getTemplateSession: mocks.getTemplateSession,
  getUserPromptPresets: async () => ({ groups: [], presets: [] }),
  listDialogFormats: async () => [{ builtin: true, id: "xml_v1", label: "XML / HTML Tags" }],
  listTemplates: async () => [template],
  saveTemplate: vi.fn(),
  saveTemplateSession: async (session: unknown) => session,
  saveTemplateSetupDraft: async (session: unknown) => session,
  saveUserPromptPresets: vi.fn(),
  templatesQueryKey: ["templates"],
  userPromptPresetsQueryKey: ["templates", "presets"],
}));
vi.mock("../../../entities/effect/repository", () => ({ effectsQueryKey: ["effects"], listEffects: async () => [] }));
vi.mock("../../../entities/plugin/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/plugin/repository")>()),
  listPluginPageSections: mocks.listPluginPageSections,
  listPluginSessionBehaviors: mocks.listPluginSessionBehaviors,
  listPluginSlotContributions: async () => [],
  pluginSessionBehaviorsQueryKey: ["plugins", "session-behaviors"],
}));

const template = {
  content: "Morning scene\n\nSystem rules",
  id: "opening",
  name: "Opening",
  path: "/templates/opening.txt",
  scenario: "Morning scene",
  system: "System rules",
  updatedAt: "now",
};

function lastSetup(changes: Record<string, unknown>) {
  return {
    background: "Room",
    effectNames: [],
    filenameStub: "Opening",
    historyPath: "",
    initSpritePath: "",
    mediaSelectionMode: "indexed",
    roomId: "",
    scenario: "Morning scene",
    system: "System rules",
    templateFileDropdown: "opening",
    voiceLanguage: "en",
    ...changes,
  };
}

let client: QueryClient;

function renderStep(step: MobileNormalChatSetupProps["step"], props: Partial<MobileNormalChatSetupProps> = {}) {
  const onNext = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <I18nProvider language="en">
        <MemoryRouter>
          <ToastProvider>
            <MobileNormalChatSetup
              editorProps={{ conversationTitle: "Night 1", createOnly: true }}
              kindLabel="Normal chat"
              onBack={vi.fn()}
              onNext={onNext}
              onTitleChange={vi.fn()}
              step={step}
              title="Night 1"
              {...props}
            />
          </ToastProvider>
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
  return { onNext };
}

const ONLY_THE_PLAYER = "Choose at least one character besides the one you play.";

describe("the phone's normal chat setup", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    client = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });
    mocks.generateTemplate.mockResolvedValue({ ...template, system: "Generated system" });
    mocks.getTemplateSession.mockResolvedValue(null);
    mocks.launchChat.mockResolvedValue({ dialogText: "launched" });
    mocks.listPluginPageSections.mockResolvedValue([]);
    mocks.listPluginSessionBehaviors.mockResolvedValue([]);
  });
  afterEach(async () => {
    await act(async () => {
      cleanup();
      client.clear();
    });
  });

  it("asks for somebody to talk to when only the player's own character is chosen", async () => {
    mocks.getTemplateSession.mockResolvedValue(
      lastSetup({ playerCharacter: "Nanami", selectedCharacters: ["Nanami"] }),
    );
    const { onNext } = renderStep(2);
    await screen.findByRole("button", { name: "Remove Nanami" });
    await waitFor(() => expect(screen.getByRole("radio", { name: "Nanami" })).toBeChecked());

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("alert")).toHaveTextContent(ONLY_THE_PLAYER);
    expect(onNext).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Add character" }));
    fireEvent.click(screen.getByRole("button", { name: /Kirigiri/ }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(await screen.findByRole("button", { name: "Next" }));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("takes no choice until the last options are back, but lets the user go back", async () => {
    let answer: (session: null) => void = () => undefined;
    mocks.getTemplateSession.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    renderStep(2);
    const add = await screen.findByRole("button", { name: "Add character" });
    expect(add.closest("[inert]")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Back" }).closest("[inert]")).toBeNull();
    // It would complain about a cast that is only not there yet.
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();

    await act(async () => answer(null));
    await waitFor(() => expect(add.closest("[inert]")).toBeNull());
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
  });

  it("does not start with only the player's own character when the last step is opened directly", async () => {
    mocks.getTemplateSession.mockResolvedValue(
      lastSetup({ playerCharacter: "Nanami", selectedCharacters: ["Nanami"] }),
    );
    renderStep(3);

    expect(await screen.findByText(ONLY_THE_PLAYER)).toBeVisible();
    expect(screen.getByRole("button", { name: "Start chat" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Start chat" }));
    expect(mocks.launchChat).not.toHaveBeenCalled();
  });

  it("lets a chat with another character start", async () => {
    mocks.getTemplateSession.mockResolvedValue(
      lastSetup({ playerCharacter: "Nanami", selectedCharacters: ["Nanami", "Kirigiri"] }),
    );
    renderStep(3);

    await waitFor(() => expect(screen.getByRole("button", { name: "Start chat" })).toBeEnabled());
    expect(screen.queryByText(ONLY_THE_PLAYER)).toBeNull();
  });

  it("shows a plugin's own options open, and folds only the stage and runtime settings", async () => {
    mocks.listPluginSessionBehaviors.mockResolvedValue([
      {
        behaviorId: "werewolf",
        defaultConfig: { preset: "6p" },
        description: "Werewolf host",
        name: "Werewolf",
        pluginId: "demo.werewolf",
        setup: {
          blocks: [
            { blockId: "characters", order: 20 },
            // Declared beside the main column on a wide screen, which the phone does not have.
            { blockId: "behavior-config", order: 10, slot: "sidebar" },
            { blockId: "stage", order: 30 },
            { blockId: "output-format", order: 40 },
          ],
          configSchema: [
            { fields: [{ key: "preset", label: "Match preset", type: "text" }], id: "rules", title: "Match rules" },
          ],
          mode: "composed",
        },
      },
    ]);
    const section = (id: string, title: string, slot: "main" | "sidebar") => ({
      behaviorIds: ["werewolf"],
      canSave: true,
      id,
      navLabel: title,
      order: 1,
      page: "template",
      pluginId: "demo.werewolf",
      pluginVersion: "0.1.0",
      renderer: "schema" as const,
      schema: [
        { fields: [{ key: "note", label: `${title} note`, type: "text" as const }], id: "g", title: `${title} group` },
      ],
      slot,
      title,
      values: { note: "" },
    });
    mocks.listPluginPageSections.mockResolvedValue([
      section("werewolf-roles", "Role cards", "main"),
      section("werewolf-lamp", "Lamp colours", "sidebar"),
    ]);
    renderStep(3, {
      editorProps: { conversationTitle: "Night 1", createOnly: true, initialBehaviorId: "werewolf" },
      kindLabel: "Werewolf",
    });

    const fold = await screen.findByRole("button", { name: "Stage & runtime settings" });
    expect(fold).toHaveAttribute("aria-expanded", "false");
    const rules = await screen.findByLabelText("Match preset");
    const roles = await screen.findByRole("heading", { name: "Role cards" });
    expect(rules).toBeVisible();
    expect(rules).toHaveValue("6p");
    expect(roles).toBeVisible();
    for (const open of [rules, roles]) {
      expect(open.compareDocumentPosition(fold) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }

    const lamp = screen.getByRole("heading", { hidden: true, name: "Lamp colours" });
    expect(lamp).not.toBeVisible();
    fireEvent.click(fold);
    expect(lamp).toBeVisible();
  });
});
