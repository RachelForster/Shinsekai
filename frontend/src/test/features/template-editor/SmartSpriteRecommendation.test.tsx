import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TemplateEditorPage } from "../../../features/template-editor/TemplateEditorPage";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { sampleConfig } from "../../../shared/platform/sampleData";
import type { Character, Sprite } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

const mockListBackgrounds = vi.fn();
const mockListCharacters = vi.fn();
const mockEnsureCharacterBriefs = vi.fn();
const mockLaunchChat = vi.fn();
const mockReconfigureConversation = vi.fn();
const mockInstallMissingRuntimeDependency = vi.fn();
const mockGetAppConfig = vi.fn();
const mockGetMemoryStatus = vi.fn();
const mockGenerateTemplate = vi.fn();
const mockGetTemplateSession = vi.fn();
const mockGetConversationSession = vi.fn();
const mockListTemplates = vi.fn();
const mockSaveTemplate = vi.fn();
const mockSaveTemplateSession = vi.fn();
const mockShowChatSurface = vi.fn();
const mockIsDesktopOnlyFeaturesHidden = vi.fn();

vi.mock("../../../entities/background/repository", () => ({
  backgroundsQueryKey: ["backgrounds"],
  listBackgrounds: () => mockListBackgrounds(),
}));

vi.mock("../../../entities/character/repository", () => ({
  charactersQueryKey: ["characters"],
  ensureCharacterBriefs: (names: string[]) => mockEnsureCharacterBriefs(names),
  listCharacters: () => mockListCharacters(),
  saveCharacter: vi.fn(),
  uploadCharacterSprites: vi.fn(),
}));

vi.mock("../../../entities/chat/repository", () => ({
  chatQueryKey: ["chat"],
  conversationsQueryKey: ["chat", "conversations"],
  getConversationSession: (id: string) => mockGetConversationSession(id),
  getChatSnapshot: () => Promise.resolve({ dialogText: "", inputDraft: "", options: [], sprites: [], status: "idle" }),
  installMissingRuntimeDependency: (input: unknown) => mockInstallMissingRuntimeDependency(input),
  launchChat: (input: unknown) => mockLaunchChat(input),
  reconfigureConversation: (id: string, input: unknown) => mockReconfigureConversation(id, input),
}));

vi.mock("../../../features/chat-startup/useChatLaunchGuard", () => ({
  useChatLaunchGuard: () => ({
    refreshRuntimeStatus: vi.fn(),
    runtimeClosing: false,
    runtimeLaunchDisabled: false,
    updateRuntimeStatusFromSnapshot: vi.fn(),
  }),
}));

vi.mock("../../../entities/config/repository", () => ({
  configQueryKey: ["config"],
  getAppConfig: () => mockGetAppConfig(),
  getMemoryStatus: (options: unknown) => mockGetMemoryStatus(options),
  saveSystemConfig: async () => sampleConfig.system_config,
}));

vi.mock("../../../entities/template/repository", () => ({
  dialogFormatsQueryKey: ["templates", "dialog-formats"],
  generateTemplate: (input: unknown) => mockGenerateTemplate(input),
  getTemplateSession: () => mockGetTemplateSession(),
  getUserPromptPresets: () => Promise.resolve({ groups: [], presets: [] }),
  listDialogFormats: () => Promise.resolve([{ builtin: true, id: "json_v1", label: "JSON" }]),
  listTemplates: () => mockListTemplates(),
  saveTemplate: (input: unknown) => mockSaveTemplate(input),
  saveTemplateSession: (input: unknown) => mockSaveTemplateSession(input),
  saveTemplateSetupDraft: async (session: unknown) => session,
  saveUserPromptPresets: vi.fn(),
  templatesQueryKey: ["templates"],
  userPromptPresetsQueryKey: ["templates", "presets"],
}));

vi.mock("../../../entities/effect/repository", () => ({
  effectsQueryKey: ["effects"],
  listEffects: () => Promise.resolve([]),
}));

vi.mock("../../../shared/desktop/chatWindow", () => ({
  showChatSurface: (...args: unknown[]) => mockShowChatSurface(...args),
}));

vi.mock("../../../shared/platform/runtimeTarget", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../shared/platform/runtimeTarget")>();
  return {
    ...actual,
    isDesktopOnlyFeaturesHidden: () => mockIsDesktopOnlyFeaturesHidden(),
  };
});

function makeSprites(count: number): Sprite[] {
  return Array.from({ length: count }, (_, index) => ({ path: `sprite_${index + 1}.png` }));
}

function makeCharacter(name: string, spriteCount: number, overrides: Partial<Character> = {}): Character {
  return {
    avatar_type: "static",
    avatars: {},
    character_brief: "Brief",
    character_setting: "Setting",
    color: "#66ccff",
    emotion_tags: "",
    name,
    pronunciation_map: {},
    speech_speed: 1,
    speech_volume: 1,
    sprite_prefix: name.toLowerCase(),
    sprite_scale: 1,
    sprites: makeSprites(spriteCount),
    ...overrides,
  };
}

const template = {
  content: "Morning scene\n\nSystem rules",
  id: "opening",
  name: "Opening",
  path: "/templates/opening.txt",
  scenario: "Morning scene",
  system: "System rules",
  updatedAt: "now",
};

const queryClients = new Set<QueryClient>();

function renderPage(props: Parameters<typeof TemplateEditorPage>[0] = {}) {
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

async function clickButton(button: HTMLElement) {
  await waitFor(() => expect(button).toBeEnabled());
  await act(async () => {
    fireEvent.click(button);
  });
}

describe("Smart sprite recommendation flow", () => {
  const baseSession = {
    background: "DefaultRoom",
    characterPromptMode: "full",
    effectNames: [],
    filenameStub: "Opening",
    historyPath: "",
    initSpritePath: "",
    mediaSelectionMode: "indexed",
    primaryCharacters: ["Aoi"],
    roomId: "",
    scenario: "Morning scene",
    selectedCharacters: ["Aoi"],
    system: "System rules",
    templateFileDropdown: "opening",
    voiceLanguage: "ja",
  };

  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    mockIsDesktopOnlyFeaturesHidden.mockReturnValue(false);
    mockListBackgrounds.mockResolvedValue([{ name: "DefaultRoom" }]);
    mockListTemplates.mockResolvedValue([template]);
    mockEnsureCharacterBriefs.mockResolvedValue({ characters: [], generatedNames: [] });
    mockGetAppConfig.mockResolvedValue(structuredClone(sampleConfig));
    mockGetMemoryStatus.mockResolvedValue({ modelCached: true, status: "ready" });
    mockGenerateTemplate.mockImplementation(async (input: { mediaSelectionMode?: string }) => ({
      ...template,
      generationMessage: "generated",
      mediaSelectionMode: input.mediaSelectionMode ?? "indexed",
      system: input.mediaSelectionMode === "semantic" ? "Semantic system" : "Indexed system",
    }));
    mockSaveTemplate.mockImplementation(async (input) => ({ ...template, ...(input as object), id: "opening" }));
    mockSaveTemplateSession.mockImplementation(async (session) => session);
    mockLaunchChat.mockResolvedValue({ dialogText: "launched" });
    mockReconfigureConversation.mockResolvedValue({ historyPath: "D:/h.json", status: "idle" });
    mockInstallMissingRuntimeDependency.mockResolvedValue({ message: "installed" });
    mockShowChatSurface.mockResolvedValue(undefined);
    mockGetTemplateSession.mockResolvedValue(baseSession);
    mockGetConversationSession.mockResolvedValue({ ...baseSession, historyPath: "D:/h.json" });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await act(async () => {
      cleanup();
      for (const client of queryClients) client.clear();
      queryClients.clear();
    });
  });

  it("does not show banner or dialog when selected character has 30 or fewer sprites", async () => {
    mockListCharacters.mockResolvedValue([makeCharacter("Aoi", 30)]);
    renderPage({ createOnly: true });
    await screen.findByText("Aoi");

    expect(screen.queryByRole("button", { name: "Enable smart sprite matching" })).not.toBeInTheDocument();
    await clickButton(screen.getByRole("button", { name: "Create and start" }));

    await waitFor(() =>
      expect(mockLaunchChat).toHaveBeenCalledWith(expect.objectContaining({ mediaSelectionMode: "indexed" })),
    );
    expect(screen.queryByRole("dialog", { name: "Enable smart sprite matching?" })).not.toBeInTheDocument();
  });

  it("shows inline banner for >30 sprites and enables semantic mode from the banner", async () => {
    mockListCharacters.mockResolvedValue([makeCharacter("Aoi", 31)]);
    renderPage({ createOnly: true });

    const enableBtn = await screen.findByRole("button", { name: "Enable smart sprite matching" });
    expect(screen.getByText(/Aoi have more than 30 sprites/)).toBeVisible();

    await clickButton(enableBtn);

    await waitFor(() => expect(mockGetMemoryStatus).toHaveBeenCalledWith({ startLoading: true }));
    await waitFor(() => expect(screen.getByText("Smart sprite matching")).toBeVisible());
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Enable smart sprite matching" })).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(mockGenerateTemplate).toHaveBeenCalledWith(expect.objectContaining({ mediaSelectionMode: "semantic" })),
    );
  });

  it("prompts on launch for >30 sprites, switches to semantic, regenerates prompt, and launches", async () => {
    mockListCharacters.mockResolvedValue([makeCharacter("Aoi", 32)]);
    renderPage({ createOnly: true });
    await screen.findByText("Aoi");

    await clickButton(screen.getByRole("button", { name: "Create and start" }));
    const dialog = await screen.findByRole("dialog", { name: "Enable smart sprite matching?" });
    expect(within(dialog).getByText("Aoi (32 sprites)")).toBeVisible();
    expect(mockLaunchChat).not.toHaveBeenCalled();

    await clickButton(within(dialog).getByRole("button", { name: "Enable & start" }));

    await waitFor(() => expect(mockGetMemoryStatus).toHaveBeenCalledWith({ startLoading: true }));
    await waitFor(() =>
      expect(mockGenerateTemplate).toHaveBeenCalledWith(expect.objectContaining({ mediaSelectionMode: "semantic" })),
    );
    await waitFor(() =>
      expect(mockLaunchChat).toHaveBeenCalledWith(
        expect.objectContaining({ mediaSelectionMode: "semantic", system: "Semantic system" }),
      ),
    );
  });

  it("continues with indexed sprites when chosen in dialog, and cancels launch when dismissed", async () => {
    mockListCharacters.mockResolvedValue([makeCharacter("Aoi", 31)]);
    renderPage({ createOnly: true });
    await screen.findByText("Aoi");

    await clickButton(screen.getByRole("button", { name: "Create and start" }));
    let dialog = await screen.findByRole("dialog", { name: "Enable smart sprite matching?" });
    await clickButton(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Enable smart sprite matching?" })).not.toBeInTheDocument();
    expect(mockLaunchChat).not.toHaveBeenCalled();

    await clickButton(screen.getByRole("button", { name: "Create and start" }));
    dialog = await screen.findByRole("dialog", { name: "Enable smart sprite matching?" });
    await clickButton(within(dialog).getByRole("button", { name: "Continue with indexed sprites" }));

    await waitFor(() =>
      expect(mockLaunchChat).toHaveBeenCalledWith(expect.objectContaining({ mediaSelectionMode: "indexed" })),
    );
  });

  it("skips reminder when semantic mode is already active", async () => {
    mockListCharacters.mockResolvedValue([makeCharacter("Aoi", 40)]);
    mockGetTemplateSession.mockResolvedValue({ ...baseSession, mediaSelectionMode: "semantic" });
    renderPage();
    await screen.findByText("Smart sprite matching");

    expect(screen.queryByRole("button", { name: "Enable smart sprite matching" })).not.toBeInTheDocument();
    await clickButton(screen.getByRole("button", { name: "Launch chat" }));

    expect(screen.queryByRole("dialog", { name: "Enable smart sprite matching?" })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(mockLaunchChat).toHaveBeenCalledWith(expect.objectContaining({ mediaSelectionMode: "semantic" })),
    );
  });

  it("keeps dialog open if mem0 installation is declined so user can continue indexed", async () => {
    mockListCharacters.mockResolvedValue([makeCharacter("Aoi", 35)]);
    mockGetMemoryStatus.mockResolvedValue({ moduleName: "mem0", packageName: "mem0ai", status: "missing_dependency" });
    vi.spyOn(window, "confirm").mockReturnValue(false);
    renderPage({ createOnly: true });
    await screen.findByText("Aoi");

    await clickButton(screen.getByRole("button", { name: "Create and start" }));
    const dialog = await screen.findByRole("dialog", { name: "Enable smart sprite matching?" });
    await clickButton(within(dialog).getByRole("button", { name: "Enable & start" }));

    await waitFor(() => expect(window.confirm).toHaveBeenCalled());
    expect(screen.getByRole("dialog", { name: "Enable smart sprite matching?" })).toBeVisible();
    expect(mockLaunchChat).not.toHaveBeenCalled();

    await clickButton(within(dialog).getByRole("button", { name: "Continue with indexed sprites" }));
    await waitFor(() =>
      expect(mockLaunchChat).toHaveBeenCalledWith(expect.objectContaining({ mediaSelectionMode: "indexed" })),
    );
  });

  it("shows banner on existing conversation edit without blocking apply with modal", async () => {
    mockListCharacters.mockResolvedValue([makeCharacter("Aoi", 33)]);
    const onApplied = vi.fn();
    renderPage({ conversationId: "chat-1", onApplied });

    expect(await screen.findByRole("button", { name: "Enable smart sprite matching" })).toBeVisible();
    await clickButton(screen.getByRole("button", { name: "Apply and continue" }));

    expect(screen.queryByRole("dialog", { name: "Enable smart sprite matching?" })).not.toBeInTheDocument();
    await waitFor(() => expect(mockReconfigureConversation).toHaveBeenCalled());
    expect(onApplied).toHaveBeenCalled();
  });

  it("suppresses banner and launch dialog in standalone/desktop-hidden runtimes", async () => {
    mockIsDesktopOnlyFeaturesHidden.mockReturnValue(true);
    mockListCharacters.mockResolvedValue([makeCharacter("Aoi", 50)]);
    renderPage({ createOnly: true });
    await screen.findByText("Aoi");

    expect(screen.queryByRole("button", { name: "Enable smart sprite matching" })).not.toBeInTheDocument();
    await clickButton(screen.getByRole("button", { name: "Create and start" }));

    expect(screen.queryByRole("dialog", { name: "Enable smart sprite matching?" })).not.toBeInTheDocument();
    await waitFor(() => expect(mockLaunchChat).toHaveBeenCalled());
  });

  it("preserves manually edited system prompt while switching to semantic on launch", async () => {
    mockListCharacters.mockResolvedValue([makeCharacter("Aoi", 31)]);
    mockGetTemplateSession.mockResolvedValue({
      ...baseSession,
      system: "Custom manual prompt",
      systemManuallyEdited: true,
    });
    renderPage({ createOnly: true });
    await screen.findByText("Aoi");

    await clickButton(screen.getByRole("button", { name: "Create and start" }));
    const dialog = await screen.findByRole("dialog", { name: "Enable smart sprite matching?" });
    expect(within(dialog).getByText(/system prompt is manually edited/i)).toBeVisible();

    await clickButton(within(dialog).getByRole("button", { name: "Enable & start" }));
    await waitFor(() =>
      expect(mockLaunchChat).toHaveBeenCalledWith(
        expect.objectContaining({ mediaSelectionMode: "semantic", system: "Custom manual prompt" }),
      ),
    );
    expect(mockGenerateTemplate).not.toHaveBeenCalled();
  });

  it("runs primary character selection before smart sprite reminder for >4 characters", async () => {
    const cast = Array.from({ length: 5 }, (_, index) => makeCharacter(`Character ${index + 1}`, index === 0 ? 31 : 5));
    mockListCharacters.mockResolvedValue(cast);
    mockGetTemplateSession.mockResolvedValue(null);
    renderPage({ createOnly: true });
    await screen.findByDisplayValue("Opening");

    await clickButton(screen.getByRole("button", { name: "Edit characters" }));
    const charDialog = await screen.findByRole("dialog", { name: "Select & configure characters" });
    await clickButton(within(charDialog).getByRole("button", { name: "Select all characters" }));
    await clickButton(within(charDialog).getByRole("button", { name: "Confirm" }));

    await clickButton(screen.getByRole("button", { name: "Create and start" }));
    const roleDialog = await screen.findByRole("dialog", { name: "Choose primary characters" });
    expect(mockLaunchChat).not.toHaveBeenCalled();

    await clickButton(within(roleDialog).getByRole("button", { name: "Apply roles" }));

    const spriteDialog = await screen.findByRole("dialog", { name: "Enable smart sprite matching?" });
    expect(within(spriteDialog).getByText("Character 1 (31 sprites)")).toBeVisible();
    expect(mockLaunchChat).not.toHaveBeenCalled();

    await clickButton(within(spriteDialog).getByRole("button", { name: "Enable & start" }));
    await waitFor(() =>
      expect(mockLaunchChat).toHaveBeenCalledWith(expect.objectContaining({ mediaSelectionMode: "semantic" })),
    );
  });

  it("persists semantic mode when saving a manually edited template enabled via the inline banner", async () => {
    mockListCharacters.mockResolvedValue([makeCharacter("Aoi", 31)]);
    mockGetTemplateSession.mockResolvedValue({
      ...baseSession,
      system: "Custom manual prompt",
      systemManuallyEdited: true,
    });
    renderPage();
    const enableBtn = await screen.findByRole("button", { name: "Enable smart sprite matching" });

    await clickButton(enableBtn);
    await waitFor(() => expect(screen.getByText("Smart sprite matching")).toBeVisible());

    await clickButton(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(mockSaveTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ mediaSelectionMode: "semantic", system: "Custom manual prompt" }),
      ),
    );
  });

  it("disables footer launch while inline smart sprite initialization is pending", async () => {
    let resolveStatus!: (value: { modelCached: boolean; status: "ready" }) => void;
    mockGetMemoryStatus.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveStatus = resolve;
        }),
    );
    mockListCharacters.mockResolvedValue([makeCharacter("Aoi", 31)]);
    renderPage({ createOnly: true });

    const enableBtn = await screen.findByRole("button", { name: "Enable smart sprite matching" });
    const launchBtn = screen.getByRole("button", { name: "Create and start" });
    expect(launchBtn).toBeEnabled();

    await act(async () => {
      fireEvent.click(enableBtn);
    });
    expect(launchBtn).toBeDisabled();
    expect(mockLaunchChat).not.toHaveBeenCalled();

    await act(async () => {
      resolveStatus({ modelCached: true, status: "ready" });
    });

    await waitFor(() => expect(launchBtn).toBeEnabled());
    await clickButton(launchBtn);

    expect(screen.queryByRole("dialog", { name: "Enable smart sprite matching?" })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(mockLaunchChat).toHaveBeenCalledWith(expect.objectContaining({ mediaSelectionMode: "semantic" })),
    );
  });
});
