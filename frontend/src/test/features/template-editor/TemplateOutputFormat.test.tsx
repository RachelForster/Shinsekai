import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TemplateEditorPage } from "../../../features/template-editor/TemplateEditorPage";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { sampleConfig } from "../../../shared/platform/sampleData";
import { ToastProvider } from "../../../shared/ui";

const mockListBackgrounds = vi.fn();
const mockListCharacters = vi.fn();
const mockEnsureCharacterBriefs = vi.fn();
const mockSaveCharacter = vi.fn();
const mockUploadCharacterSprites = vi.fn();
const mockLaunchChat = vi.fn();
const mockReconfigureConversation = vi.fn();
const mockGetChatSnapshot = vi.fn();
const mockInstallMissingRuntimeDependency = vi.fn();
const mockGetAppConfig = vi.fn();
const mockGetMemoryStatus = vi.fn();
const mockSaveSystemConfig = vi.fn();
const mockGenerateTemplate = vi.fn();
const mockGetTemplateSession = vi.fn();
const mockGetConversationSession = vi.fn();
const mockListDialogFormats = vi.fn();
const mockListEffects = vi.fn();
const mockListTemplates = vi.fn();
const mockRefreshRuntimeStatus = vi.fn();
const mockSaveTemplate = vi.fn();
const mockSaveTemplateSession = vi.fn();
const mockGetUserPromptPresets = vi.fn();
const mockSaveUserPromptPresets = vi.fn();
const mockShowChatSurface = vi.fn();
const mockUpdateRuntimeStatusFromSnapshot = vi.fn();
const mockUseChatLaunchGuard = vi.fn();

vi.mock("../../../entities/background/repository", () => ({
  backgroundsQueryKey: ["backgrounds"],
  listBackgrounds: () => mockListBackgrounds(),
}));

vi.mock("../../../entities/character/repository", () => ({
  charactersQueryKey: ["characters"],
  ensureCharacterBriefs: (names: string[]) => mockEnsureCharacterBriefs(names),
  listCharacters: () => mockListCharacters(),
  saveCharacter: (character: unknown, originalName?: string) => mockSaveCharacter(character, originalName),
  uploadCharacterSprites: (input: unknown) => mockUploadCharacterSprites(input),
}));

vi.mock("../../../entities/effect/repository", () => ({
  effectsQueryKey: ["effects"],
  listEffects: () => mockListEffects(),
}));

vi.mock("../../../entities/chat/repository", () => ({
  chatQueryKey: ["chat"],
  conversationsQueryKey: ["chat", "conversations"],
  getConversationSession: (id: string) => mockGetConversationSession(id),
  getChatSnapshot: () => mockGetChatSnapshot(),
  installMissingRuntimeDependency: (input: unknown) => mockInstallMissingRuntimeDependency(input),
  launchChat: (input: unknown) => mockLaunchChat(input),
  reconfigureConversation: (id: string, input: unknown) => mockReconfigureConversation(id, input),
}));

vi.mock("../../../features/chat-startup/useChatLaunchGuard", () => ({
  useChatLaunchGuard: () => mockUseChatLaunchGuard(),
}));

vi.mock("../../../entities/config/repository", () => ({
  configQueryKey: ["config"],
  getAppConfig: () => mockGetAppConfig(),
  getMemoryStatus: (options: unknown) => mockGetMemoryStatus(options),
  saveSystemConfig: (input: unknown) => mockSaveSystemConfig(input),
}));

vi.mock("../../../entities/template/repository", () => ({
  dialogFormatsQueryKey: ["templates", "dialog-formats"],
  generateTemplate: (input: unknown) => mockGenerateTemplate(input),
  getTemplateSession: () => mockGetTemplateSession(),
  getUserPromptPresets: () => mockGetUserPromptPresets(),
  listDialogFormats: () => mockListDialogFormats(),
  listTemplates: () => mockListTemplates(),
  saveTemplate: (input: unknown) => mockSaveTemplate(input),
  saveTemplateSession: (input: unknown) => mockSaveTemplateSession(input),
  saveTemplateSetupDraft: async (session: unknown) => session,
  saveUserPromptPresets: (library: unknown) => mockSaveUserPromptPresets(library),
  templatesQueryKey: ["templates"],
  userPromptPresetsQueryKey: ["templates", "presets"],
}));

vi.mock("../../../shared/desktop/chatWindow", () => ({
  showChatSurface: (...args: unknown[]) => mockShowChatSurface(...args),
}));

const queryClients = new Set<QueryClient>();

function renderEditor(props: Parameters<typeof TemplateEditorPage>[0] = {}) {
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

describe("TemplateEditorPage outputFormat selector", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockUseChatLaunchGuard.mockReturnValue({
      refreshRuntimeStatus: mockRefreshRuntimeStatus,
      runtimeLaunchDisabled: false,
      updateRuntimeStatusFromSnapshot: mockUpdateRuntimeStatusFromSnapshot,
    });
    mockListDialogFormats.mockResolvedValue([
      { id: "xml_v1", label: "XML / HTML Tags (transitions & motions)", builtin: true },
      { id: "renpy_v1", label: "Ren'Py Script DSL (transitions & motions)", builtin: true },
      { id: "json_v1", label: "JSON (classic compatible)", builtin: true },
      { id: "custom_dsl", label: "Custom Plugin DSL", builtin: false },
    ]);
    mockListTemplates.mockResolvedValue([]);
    mockGetTemplateSession.mockResolvedValue(null);
    mockGetUserPromptPresets.mockResolvedValue({ groups: [], presets: [] });
    mockSaveUserPromptPresets.mockImplementation(async (lib) => lib);
    mockGetAppConfig.mockResolvedValue(structuredClone(sampleConfig));
    mockGetMemoryStatus.mockResolvedValue({ modelCached: true, status: "ready" });
    mockListCharacters.mockResolvedValue([{ color: "#66ccff", name: "Nanami" }]);
    mockListBackgrounds.mockResolvedValue([{ name: "Room" }]);
    mockListEffects.mockResolvedValue([]);
    mockEnsureCharacterBriefs.mockResolvedValue({ characters: [], generatedNames: [] });
    mockGenerateTemplate.mockResolvedValue({
      content: "Generated scenario\n\nGenerated rules",
      generationMessage: "ok",
      id: "",
      name: "New Template",
      outputFormat: "json_v1",
      path: "",
      scenario: "Generated scenario",
      system: "Generated rules",
      updatedAt: "",
    });
    mockSaveTemplateSession.mockImplementation(async (session) => session);
    mockLaunchChat.mockResolvedValue({ dialogText: "launched" });
    mockGetChatSnapshot.mockResolvedValue({
      dialogText: "",
      inputDraft: "",
      options: [],
      sprites: [],
      status: "idle",
    });
    mockShowChatSurface.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    for (const client of queryClients) {
      client.clear();
    }
    queryClients.clear();
  });

  it("defaults new templates to xml_v1 and forwards outputFormat when changed in SystemPromptDialog", async () => {
    renderEditor({ createOnly: true });

    expect(await screen.findByText(/Format: XML \/ HTML Tags/)).toBeInTheDocument();

    const editSystemBtn = await screen.findByRole("button", { name: "Edit system prompt" });
    await act(async () => {
      fireEvent.click(editSystemBtn);
    });
    const dialog = await screen.findByRole("dialog", { name: "Edit system prompt & generation rules" });
    const formatCombo = within(dialog).getByRole("combobox", { name: "Output format" });
    expect(formatCombo).toHaveTextContent("XML / HTML Tags");

    fireEvent.click(formatCombo);
    expect(await screen.findByRole("option", { name: "Custom Plugin DSL" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: /JSON \(classic compatible\)/ }));
    expect(formatCombo).toHaveTextContent("JSON (classic compatible)");

    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.getByText(/Format: JSON \(classic compatible\)/)).toBeInTheDocument());
  });

  it("restores legacy templates without outputFormat as json_v1", async () => {
    mockListTemplates.mockResolvedValue([
      {
        content: "Old scenario\n\nOld system",
        id: "legacy",
        name: "Legacy",
        path: "/templates/legacy.txt",
        scenario: "Old scenario",
        system: "Old system",
        updatedAt: "2025-01-01",
      },
    ]);

    renderEditor();

    expect(await screen.findByText(/Format: JSON \(classic compatible\)/)).toBeInTheDocument();
  });

  it("restores saved xml_v1 template with xml_v1 format", async () => {
    mockListTemplates.mockResolvedValue([
      {
        content: "Modern scenario\n\nModern system",
        id: "modern",
        name: "Modern",
        outputFormat: "xml_v1",
        path: "/templates/modern.txt",
        scenario: "Modern scenario",
        system: "Modern system",
        updatedAt: "2026-11-24",
      },
    ]);

    renderEditor();

    expect(await screen.findByText(/Format: XML \/ HTML Tags/)).toBeInTheDocument();
  });

  it("enforces json_v1 for fresh createOnly drafts when listDialogFormats exposes only json_v1", async () => {
    mockListDialogFormats.mockResolvedValue([{ id: "json_v1", label: "JSON (classic compatible)", builtin: true }]);

    renderEditor({ createOnly: true });

    expect(await screen.findByText(/Format: JSON \(classic compatible\)/)).toBeInTheDocument();

    const editSystemBtn = await screen.findByRole("button", { name: "Edit system prompt" });
    await act(async () => {
      fireEvent.click(editSystemBtn);
    });
    const dialog = await screen.findByRole("dialog", { name: "Edit system prompt & generation rules" });
    const formatCombo = within(dialog).getByRole("combobox", { name: "Output format" });
    expect(formatCombo).toHaveTextContent("JSON (classic compatible)");

    fireEvent.click(formatCombo);
    expect(await screen.findByRole("option", { name: /JSON \(classic compatible\)/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /XML/ })).not.toBeInTheDocument();
  });

  it("normalizes restored xml_v1 template and launch session to json_v1 when xml_v1 is unavailable", async () => {
    mockListDialogFormats.mockResolvedValue([{ id: "json_v1", label: "JSON (classic compatible)", builtin: true }]);
    mockGetTemplateSession.mockResolvedValue({
      background: "Room",
      outputFormat: "xml_v1",
      selectedCharacters: ["Nanami"],
    });
    mockListTemplates.mockResolvedValue([
      {
        content: "Modern scenario\n\nModern system",
        id: "modern",
        name: "Modern",
        outputFormat: "xml_v1",
        path: "/templates/modern.txt",
        scenario: "Modern scenario",
        system: "Modern system",
        updatedAt: "2026-11-24",
      },
    ]);

    renderEditor();

    expect(await screen.findByText(/Format: JSON \(classic compatible\)/)).toBeInTheDocument();

    const editSystemBtn = await screen.findByRole("button", { name: "Edit system prompt" });
    await act(async () => {
      fireEvent.click(editSystemBtn);
    });
    const dialog = await screen.findByRole("dialog", { name: "Edit system prompt & generation rules" });
    const formatCombo = within(dialog).getByRole("combobox", { name: "Output format" });
    expect(formatCombo).toHaveTextContent("JSON (classic compatible)");

    fireEvent.click(formatCombo);
    expect(screen.queryByRole("option", { name: /XML/ })).not.toBeInTheDocument();
  });

  it("displays built-in renpy_v1 format with backend-supplied localized label and updates selection", async () => {
    mockGetTemplateSession.mockResolvedValue({
      background: "Room",
      outputFormat: "xml_v1",
      selectedCharacters: ["Nanami"],
    });
    mockListTemplates.mockResolvedValue([
      {
        content: "Starter scenario\n\nStarter rules",
        id: "starter.txt",
        name: "Starter",
        outputFormat: "xml_v1",
        path: "/templates/starter.txt",
        scenario: "Starter scenario",
        system: "Starter rules",
        updatedAt: "2026-11-26",
      },
    ]);
    renderEditor();

    const editSystemBtn = await screen.findByRole("button", { name: "Edit system prompt" });
    await act(async () => {
      fireEvent.click(editSystemBtn);
    });
    const dialog = await screen.findByRole("dialog", { name: "Edit system prompt & generation rules" });
    const formatCombo = within(dialog).getByRole("combobox", { name: "Output format" });

    fireEvent.click(formatCombo);
    const renpyOption = await screen.findByRole("option", {
      name: /Ren'Py Script DSL \(transitions & motions\)/,
    });
    fireEvent.click(renpyOption);
    expect(formatCombo).toHaveTextContent("Ren'Py Script DSL (transitions & motions)");

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));
    });
    await waitFor(() =>
      expect(mockGenerateTemplate).toHaveBeenCalledWith(expect.objectContaining({ outputFormat: "renpy_v1" })),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await waitFor(() =>
      expect(screen.getByText(/Format: Ren'Py Script DSL \(transitions & motions\)/)).toBeInTheDocument(),
    );
  });

  it("keeps xml_v1 when restoring a conversation even if legacy templates exist", async () => {
    mockListTemplates.mockResolvedValue([
      {
        content: "Legacy scenario\n\nLegacy system",
        id: "legacy.txt",
        name: "Legacy",
        path: "/templates/legacy.txt",
        scenario: "Legacy scenario",
        system: "Legacy system",
        updatedAt: "2025-01-01",
      },
    ]);
    mockGetConversationSession.mockResolvedValue({
      background: "Room",
      historyPath: "/chat/conv-1",
      outputFormat: "xml_v1",
      scenario: "Saved scenario",
      selectedCharacters: ["Nanami"],
      system: "Saved rules",
      templateFileDropdown: "legacy.txt",
    });
    mockReconfigureConversation.mockResolvedValue({ dialogText: "updated" });

    renderEditor({ conversationId: "conv-1" });

    const applyBtn = await screen.findByRole("button", { name: "Apply and continue" });
    await waitFor(() => expect(applyBtn).toBeEnabled());
    expect(screen.getByText(/Format: XML \/ HTML Tags/)).toBeInTheDocument();
    expect(screen.getByLabelText("Background")).toHaveValue(["Room"]);

    await act(async () => {
      fireEvent.click(applyBtn);
    });
    await waitFor(() =>
      expect(mockReconfigureConversation).toHaveBeenCalledWith(
        "conv-1",
        expect.objectContaining({
          backgroundName: "Room",
          outputFormat: "xml_v1",
        }),
      ),
    );
  });

  it("keeps restored background while backgrounds load asynchronously and falls back only if missing", async () => {
    let resolveBackgrounds!: (items: Array<{ name: string }>) => void;
    mockListBackgrounds.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveBackgrounds = resolve;
        }),
    );
    mockGetConversationSession.mockResolvedValue({
      background: "Starlight Observatory",
      historyPath: "/chat/conv-bg",
      outputFormat: "xml_v1",
      selectedCharacters: ["Nanami"],
      system: "Saved rules",
    });

    renderEditor({ conversationId: "conv-bg" });

    await waitFor(() => expect(screen.getByLabelText("Background")).toHaveValue(["Starlight Observatory"]));
    expect(await screen.findByText(/Format: XML \/ HTML Tags/)).toBeInTheDocument();

    await act(async () => {
      resolveBackgrounds([{ name: "Room" }, { name: "Starlight Observatory" }]);
    });
    await waitFor(() => expect(screen.getByLabelText("Background")).toHaveValue(["Starlight Observatory"]));
  });

  it("falls back to transparent background only after loaded backgrounds omit the saved one", async () => {
    let resolveBackgrounds!: (items: Array<{ name: string }>) => void;
    mockListBackgrounds.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveBackgrounds = resolve;
        }),
    );
    mockGetConversationSession.mockResolvedValue({
      background: "Deleted Observatory",
      historyPath: "/chat/conv-missing-bg",
      outputFormat: "xml_v1",
      selectedCharacters: ["Nanami"],
      system: "Saved rules",
    });

    renderEditor({ conversationId: "conv-missing-bg" });
    await waitFor(() => expect(screen.getByLabelText("Background")).toHaveValue(["Deleted Observatory"]));

    await act(async () => {
      resolveBackgrounds([{ name: "Room" }]);
    });
    await waitFor(() => expect(screen.getByLabelText("Background")).toHaveValue(["透明场景"]));
  });

  it("preserves remembered xml_v1 format and background in createOnly mode", async () => {
    mockListTemplates.mockResolvedValue([
      {
        content: "Legacy scenario\n\nLegacy system",
        id: "legacy.txt",
        name: "Legacy",
        path: "/templates/legacy.txt",
        scenario: "Legacy scenario",
        system: "Legacy system",
        updatedAt: "2025-01-01",
      },
    ]);
    mockGetTemplateSession.mockResolvedValue({
      background: "Room",
      mediaSelectionMode: "indexed",
      outputFormat: "xml_v1",
      scenario: "Remembered scenario",
      selectedCharacters: ["Nanami"],
      system: "Remembered XML rules",
      templateFileDropdown: "legacy.txt",
    });

    renderEditor({ createOnly: true });

    const launchBtn = await screen.findByRole("button", { name: "Create and start" });
    await waitFor(() => expect(launchBtn).toBeEnabled());
    expect(screen.getByText(/Format: XML \/ HTML Tags/)).toBeInTheDocument();
    expect(screen.getByLabelText("Background")).toHaveValue(["Room"]);

    await act(async () => {
      fireEvent.click(launchBtn);
    });
    await waitFor(() =>
      expect(mockLaunchChat).toHaveBeenCalledWith(
        expect.objectContaining({
          backgroundName: "Room",
          outputFormat: "xml_v1",
        }),
      ),
    );
  });
});
