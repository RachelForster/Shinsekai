import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TemplateEditorPage } from "../../../features/template-editor/TemplateEditorPage";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { sampleConfig } from "../../../shared/platform/sampleData";
import type { TemplateLaunchSession } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

const mocks = vi.hoisted(() => ({
  generateTemplate: vi.fn(),
  getConversationSession: vi.fn(),
  getTemplateSession: vi.fn(),
  launchChat: vi.fn(),
  listBackgrounds: vi.fn(),
  listPluginSessionBehaviors: vi.fn(),
  saveTemplateSession: vi.fn(),
  saveTemplateSetupDraft: vi.fn(),
}));

vi.mock("../../../entities/background/repository", () => ({
  backgroundsQueryKey: ["backgrounds"],
  listBackgrounds: () => mocks.listBackgrounds(),
}));
vi.mock("../../../entities/character/repository", () => ({
  charactersQueryKey: ["characters"],
  ensureCharacterBriefs: vi.fn(),
  listCharacters: async () => [
    { color: "#66ccff", name: "Nanami" },
    { color: "#ff99aa", name: "Mika" },
  ],
}));
vi.mock("../../../entities/chat/repository", () => ({
  chatQueryKey: ["chat"],
  conversationsQueryKey: ["chat", "conversations"],
  getChatSnapshot: vi.fn(),
  getConversationSession: (id: string) => mocks.getConversationSession(id),
  installMissingRuntimeDependency: vi.fn(),
  launchChat: (payload: unknown) => mocks.launchChat(payload),
  reconfigureConversation: vi.fn(),
}));
vi.mock("../../../entities/config/repository", () => ({
  configQueryKey: ["config"],
  getAppConfig: async () => structuredClone(sampleConfig),
  getMemoryStatus: async () => ({ modelCached: true, status: "ready" }),
  saveSystemConfig: vi.fn(),
}));
vi.mock("../../../entities/effect/repository", () => ({ effectsQueryKey: ["effects"], listEffects: async () => [] }));
vi.mock("../../../entities/plugin/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/plugin/repository")>()),
  listPluginPageSections: async () => [],
  listPluginSessionBehaviors: () => mocks.listPluginSessionBehaviors(),
  listPluginSlotContributions: async () => [],
}));
vi.mock("../../../entities/template/repository", () => ({
  dialogFormatsQueryKey: ["templates", "dialog-formats"],
  generateTemplate: (input: unknown) => mocks.generateTemplate(input),
  getTemplateSession: () => mocks.getTemplateSession(),
  getUserPromptPresets: async () => ({ groups: [], presets: [] }),
  listDialogFormats: async () => [{ id: "xml_v1", label: "XML / HTML Tags", builtin: true }],
  listTemplates: async () => [],
  saveTemplate: vi.fn(),
  saveTemplateSession: (session: unknown) => mocks.saveTemplateSession(session),
  saveTemplateSetupDraft: (session: unknown) => mocks.saveTemplateSetupDraft(session),
  saveUserPromptPresets: vi.fn(),
  templatesQueryKey: ["templates"],
  userPromptPresetsQueryKey: ["templates", "presets"],
}));
vi.mock("../../../features/chat-startup/useChatLaunchGuard", () => ({
  useChatLaunchGuard: () => ({
    refreshRuntimeStatus: vi.fn(),
    runtimeLaunchDisabled: false,
    updateRuntimeStatusFromSnapshot: vi.fn(),
  }),
}));
vi.mock("../../../shared/desktop/chatWindow", () => ({ showChatSurface: vi.fn() }));

const lastChat: TemplateLaunchSession = {
  allowPlayerDialogue: true,
  background: "Room",
  characterPromptMode: "full",
  effectNames: [],
  filenameStub: "Evening",
  historyPath: "D:/history/chosen",
  initSpritePath: "",
  maxDialogItems: 0,
  maxSpeechChars: 0,
  mediaSelectionMode: "indexed",
  memoryMode: "shared",
  outputFormat: "xml_v1",
  playerCharacter: "",
  primaryCharacters: ["Nanami"],
  readPlayerSpeech: false,
  roomId: "",
  scenario: "Saved scene",
  selectedCharacters: ["Nanami"],
  system: "Saved rules",
  templateFileDropdown: "",
  useCg: false,
  useChoice: false,
  useCot: false,
  useEffect: true,
  useNarration: false,
  useStat: true,
  useTranslation: false,
  voiceLanguage: "en",
};

let client: QueryClient;

function newClient() {
  return new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false, staleTime: 5 * 60_000 } },
  });
}

function openPage(props: Parameters<typeof TemplateEditorPage>[0] = { createOnly: true }) {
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

async function pageReady() {
  await screen.findByText("Nanami");
  // Let the lists arrive and the restored values settle.
  await pause(1500);
}

async function choose(name: string, option: string) {
  fireEvent.click(screen.getByRole("combobox", { name }));
  fireEvent.click(await screen.findByRole("option", { name: option }));
}

function chooseBackground(value: string) {
  const select = screen.getByLabelText("Background") as HTMLSelectElement;
  const current = Array.from(select.selectedOptions).map((option) => option.value);
  if (!current.includes(value)) {
    fireEvent.change(select, { target: { value } });
  }
  for (const selected of current) {
    if (selected !== value && selected !== "透明场景") {
      fireEvent.change(select, { target: { value: selected } });
    }
  }
}

/** Advances in small steps so React renders between timers, as it does for a user. */
async function pause(ms: number) {
  for (let passed = 0; passed <= ms; passed += 100) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
  }
}

const MEMORY = "Long-term memory isolation";

describe("the new-chat page remembers its latest settings", () => {
  let stored: TemplateLaunchSession | null;

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.resetAllMocks();
    localStorage.clear();
    client = newClient();
    stored = structuredClone(lastChat);
    mocks.getTemplateSession.mockImplementation(async () => structuredClone(stored));
    mocks.getConversationSession.mockImplementation(async () => structuredClone(lastChat));
    mocks.saveTemplateSetupDraft.mockImplementation(async (session: TemplateLaunchSession) => {
      stored = { ...structuredClone(session), historyPath: lastChat.historyPath };
      return structuredClone(stored);
    });
    mocks.saveTemplateSession.mockImplementation(async (session) => session);
    mocks.listBackgrounds.mockResolvedValue([{ name: "Room" }, { name: "Park" }]);
    mocks.listPluginSessionBehaviors.mockResolvedValue([]);
    mocks.generateTemplate.mockImplementation(async (input) => ({
      id: "",
      name: input.name,
      scenario: input.scenario,
      system: `rules for ${input.backgroundName}`,
      mediaSelectionMode: input.mediaSelectionMode,
      outputFormat: "xml_v1",
    }));
    mocks.launchChat.mockResolvedValue({ dialogText: "launched", status: "idle" });
  });

  afterEach(() => {
    cleanup();
    client.clear();
    vi.useRealTimers();
  });

  it("opens with the recorded values and saves nothing by itself", async () => {
    openPage();
    await pageReady();

    expect(screen.getByRole("combobox", { name: MEMORY })).toHaveTextContent("Shared");
    expect(screen.getByLabelText("Background")).toHaveValue(["Room"]);
    expect(mocks.saveTemplateSetupDraft).not.toHaveBeenCalled();
  });

  it("brings edits back after leaving without starting a chat, also in a new app run", async () => {
    const first = openPage();
    await pageReady();
    chooseBackground("Park");
    await choose(MEMORY, "Inherit read-only");
    await pause(1500);

    expect(stored).toMatchObject({ background: "Park", memoryMode: "inherit_readonly", system: "rules for Park" });
    expect(stored).not.toHaveProperty("systemStale");
    expect(mocks.launchChat).not.toHaveBeenCalled();
    first.unmount();

    const second = openPage();
    await pageReady();
    expect(screen.getByLabelText("Background")).toHaveValue(["Park"]);
    expect(screen.getByRole("combobox", { name: MEMORY })).toHaveTextContent("Inherit read-only");
    second.unmount();

    client.clear();
    client = newClient();
    openPage();
    await pageReady();
    expect(screen.getByLabelText("Background")).toHaveValue(["Park"]);
    expect(screen.getByRole("combobox", { name: MEMORY })).toHaveTextContent("Inherit read-only");
  });

  it("saves at once when the page is left right after an edit, and marks an outdated prompt", async () => {
    const page = openPage();
    await pageReady();
    chooseBackground("Park");
    page.unmount();
    await pause(0);

    expect(stored).toMatchObject({ background: "Park", system: "Saved rules", systemStale: true });
  });

  it("records going back to the earlier value too", async () => {
    openPage();
    await pageReady();
    await choose(MEMORY, "Inherit read-only");
    await pause(1500);
    await choose(MEMORY, "Shared across saves");
    await pause(1500);

    expect(stored?.memoryMode).toBe("shared");
  });

  it("does not replace a recorded background while the list is still loading or failed", async () => {
    mocks.listBackgrounds.mockRejectedValue(new Error("offline"));
    openPage();
    await pause(3000);

    expect(mocks.saveTemplateSetupDraft).not.toHaveBeenCalled();
  });

  it("says so when the settings could not be saved", async () => {
    mocks.saveTemplateSetupDraft.mockRejectedValue(new Error("disk full"));
    openPage();
    await pageReady();
    chooseBackground("Park");
    await pause(1500);

    expect(await screen.findByText(/could not be remembered/)).toBeVisible();
  });

  it("leaves an existing conversation's settings out of the new-chat record", async () => {
    openPage({ conversationId: "chosen", onApplied: vi.fn() });
    await pageReady();
    chooseBackground("Park");
    await pause(1500);

    expect(mocks.saveTemplateSetupDraft).not.toHaveBeenCalled();
  });

  describe("next to a plugin mode that fills the page with its own settings", () => {
    const MODE = "Plugin gameplay mode";
    const ORDINARY = "Default chat mode";

    beforeEach(() => {
      mocks.listPluginSessionBehaviors.mockResolvedValue([
        {
          behaviorId: "werewolf",
          defaultConfig: {},
          description: "",
          name: "Werewolf Game",
          pluginId: "demo.werewolf",
          setup: { defaults: { background: "Room", baseScenario: "Night falls", memoryMode: "isolated" } },
        },
      ]);
    });

    it("saves edits made just before the switch and brings them back afterwards", async () => {
      openPage();
      await pageReady();
      chooseBackground("Park");
      await choose(MEMORY, "Inherit read-only");
      await choose(MODE, "Werewolf Game");
      await pause(1500);

      expect(stored).toMatchObject({ background: "Park", memoryMode: "inherit_readonly", scenario: "Saved scene" });
      expect(screen.getByLabelText("Background")).toHaveValue(["Room"]);
      expect(screen.getByRole("combobox", { name: MEMORY })).toHaveTextContent("Isolated");

      await choose(MODE, ORDINARY);
      expect(screen.getByLabelText("Background")).toHaveValue(["Park"]);
      expect(screen.getByRole("combobox", { name: MEMORY })).toHaveTextContent("Inherit read-only");
      await pause(1500);
      expect(stored).toMatchObject({ background: "Park", memoryMode: "inherit_readonly", scenario: "Saved scene" });

      await choose(MEMORY, "Shared across saves");
      await pause(1500);
      expect(stored).toMatchObject({
        background: "Park",
        memoryMode: "shared",
        scenario: "Saved scene",
        system: "rules for Park",
      });
      expect(stored).not.toHaveProperty("systemStale");
    });

    it("shows the recorded settings when a page opened in the plugin mode goes back to ordinary", async () => {
      openPage({ createOnly: true, initialBehaviorId: "werewolf" });
      await pageReady();
      expect(screen.getByRole("combobox", { name: MEMORY })).toHaveTextContent("Isolated");

      await choose(MODE, ORDINARY);
      await pause(1500);
      expect(screen.getByRole("combobox", { name: MEMORY })).toHaveTextContent("Shared");
      expect(stored).toEqual(lastChat);

      chooseBackground("Park");
      await pause(1500);
      expect(stored).toMatchObject({ background: "Park", memoryMode: "shared", scenario: "Saved scene" });
    });

    it("does not let a prompt that was written for the plugin mode into the ordinary settings", async () => {
      openPage();
      await pageReady();
      await choose(MODE, "Werewolf Game");
      await pause(300);
      let finish: (value: unknown) => void = () => undefined;
      mocks.generateTemplate.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
      chooseBackground("Park");
      await pause(300);
      await choose(MODE, ORDINARY);
      await act(async () => {
        finish({ id: "", name: "Evening", scenario: "Night falls", system: "werewolf rules", outputFormat: "xml_v1" });
      });
      await pause(1500);
      await choose(MEMORY, "Inherit read-only");
      await pause(1500);

      expect(stored).toMatchObject({ background: "Room", scenario: "Saved scene", system: "Saved rules" });
    });

    it("writes the prompt again when the switch interrupted it", async () => {
      openPage();
      await pageReady();
      let finish: (value: unknown) => void = () => undefined;
      mocks.generateTemplate.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
      chooseBackground("Park");
      await pause(300);
      await choose(MODE, "Werewolf Game");
      await act(async () => {
        finish({ id: "", name: "Evening", scenario: "Saved scene", system: "rules for Park", outputFormat: "xml_v1" });
      });
      await pause(1500);
      await choose(MODE, ORDINARY);
      await pause(1500);

      expect(stored).toMatchObject({ background: "Park", scenario: "Saved scene", system: "rules for Park" });
      expect(stored).not.toHaveProperty("systemStale");
    });
  });

  it("passes the remembered memory mode to a new chat", async () => {
    openPage();
    await pageReady();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Create and start" }));
    });

    await waitFor(() =>
      expect(mocks.launchChat).toHaveBeenCalledWith(expect.objectContaining({ memoryMode: "shared" })),
    );
  });
});
