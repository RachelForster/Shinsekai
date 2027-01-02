import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TemplateEditorPage } from "../../../features/template-editor/TemplateEditorPage";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { sampleConfig } from "../../../shared/platform/sampleData";
import { ToastProvider } from "../../../shared/ui";

const mockListBackgrounds = vi.fn();
const mockListCharacters = vi.fn();
const mockEnsureCharacterBriefs = vi.fn();
const mockLaunchChat = vi.fn();
const mockReconfigureConversation = vi.fn();
const mockGetAppConfig = vi.fn();
const mockGetMemoryStatus = vi.fn();
const mockGenerateTemplate = vi.fn();
const mockGetTemplateSession = vi.fn();
const mockGetConversationSession = vi.fn();
const mockListDialogFormats = vi.fn();
const mockListEffects = vi.fn();
const mockListTemplates = vi.fn();
const mockSaveTemplate = vi.fn();
const mockSaveTemplateSession = vi.fn();
const mockGetUserPromptPresets = vi.fn();
const mockSaveUserPromptPresets = vi.fn();
const mockUseChatLaunchGuard = vi.fn();

vi.mock("../../../entities/background/repository", () => ({
  backgroundsQueryKey: ["backgrounds"],
  listBackgrounds: () => mockListBackgrounds(),
}));

vi.mock("../../../entities/character/repository", () => ({
  charactersQueryKey: ["characters"],
  ensureCharacterBriefs: (names: string[]) => mockEnsureCharacterBriefs(names),
  listCharacters: () => mockListCharacters(),
}));

vi.mock("../../../entities/effect/repository", () => ({
  effectsQueryKey: ["effects"],
  listEffects: () => mockListEffects(),
}));

vi.mock("../../../entities/chat/repository", () => ({
  chatQueryKey: ["chat"],
  conversationsQueryKey: ["chat", "conversations"],
  getConversationSession: (id: string) => mockGetConversationSession(id),
  installMissingRuntimeDependency: vi.fn(),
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
  saveSystemConfig: vi.fn(),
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

describe("TemplateEditorPage catalog validation before launch", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockUseChatLaunchGuard.mockReturnValue({
      refreshRuntimeStatus: vi.fn(),
      runtimeLaunchDisabled: false,
      updateRuntimeStatusFromSnapshot: vi.fn(),
    });
    mockListDialogFormats.mockResolvedValue([
      { id: "xml_v1", label: "XML / HTML Tags (transitions & motions)", builtin: true },
      { id: "json_v1", label: "JSON (classic compatible)", builtin: true },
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
      id: "",
      name: "New Template",
      outputFormat: "xml_v1",
      path: "",
      scenario: "Generated scenario",
      system: "Generated rules",
      updatedAt: "",
    });
    mockSaveTemplateSession.mockImplementation(async (session) => session);
    mockLaunchChat.mockResolvedValue({ dialogText: "launched" });
    mockReconfigureConversation.mockResolvedValue({ dialogText: "updated" });
  });

  afterEach(() => {
    cleanup();
    for (const client of queryClients) {
      client.clear();
    }
    queryClients.clear();
  });

  it("disables Apply until backgrounds load and resets a deleted background before submitting", async () => {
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

    const applyBtn = screen.getByRole("button", { name: "Apply and continue" });
    expect(applyBtn).toBeDisabled();
    fireEvent.click(applyBtn);
    expect(mockReconfigureConversation).not.toHaveBeenCalled();

    await act(async () => {
      resolveBackgrounds([{ name: "Room" }]);
    });
    await waitFor(() => expect(screen.getByLabelText("Background")).toHaveValue(["透明场景"]));
    await waitFor(() => expect(applyBtn).toBeEnabled());

    await act(async () => {
      fireEvent.click(applyBtn);
    });
    await waitFor(() =>
      expect(mockReconfigureConversation).toHaveBeenCalledWith(
        "conv-missing-bg",
        expect.objectContaining({ backgroundName: "透明场景" }),
      ),
    );
  });

  it("disables Apply until dialog formats load and normalizes an uninstalled plugin format", async () => {
    let resolveFormats!: (items: Array<{ id: string; label: string; builtin: boolean }>) => void;
    mockListDialogFormats.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFormats = resolve;
        }),
    );
    mockGetConversationSession.mockResolvedValue({
      background: "Room",
      historyPath: "/chat/conv-stale-fmt",
      outputFormat: "removed_plugin_dsl",
      selectedCharacters: ["Nanami"],
      system: "Saved rules",
    });

    renderEditor({ conversationId: "conv-stale-fmt" });

    const applyBtn = await screen.findByRole("button", { name: "Apply and continue" });
    await waitFor(() => expect(screen.getByLabelText("Background")).toHaveValue(["Room"]));
    expect(applyBtn).toBeDisabled();
    fireEvent.click(applyBtn);
    expect(mockReconfigureConversation).not.toHaveBeenCalled();

    await act(async () => {
      resolveFormats([
        { id: "xml_v1", label: "XML / HTML Tags (transitions & motions)", builtin: true },
        { id: "json_v1", label: "JSON (classic compatible)", builtin: true },
      ]);
    });

    await waitFor(() => expect(screen.getByText(/Format: XML \/ HTML Tags/)).toBeInTheDocument());
    await waitFor(() => expect(applyBtn).toBeEnabled());

    await act(async () => {
      fireEvent.click(applyBtn);
    });
    await waitFor(() =>
      expect(mockReconfigureConversation).toHaveBeenCalledWith(
        "conv-stale-fmt",
        expect.objectContaining({
          outputFormat: "xml_v1",
          editorSession: expect.objectContaining({ outputFormat: "xml_v1" }),
        }),
      ),
    );
  });

  it("normalizes unvalidated background to transparent on launch when backgrounds fail to load", async () => {
    mockListBackgrounds.mockRejectedValueOnce(new Error("catalog unavailable"));
    mockGetConversationSession.mockResolvedValue({
      background: "Unverified Observatory",
      historyPath: "/chat/conv-failed-bg",
      outputFormat: "xml_v1",
      selectedCharacters: ["Nanami"],
      system: "Saved rules",
    });

    renderEditor({ conversationId: "conv-failed-bg" });

    const applyBtn = await screen.findByRole("button", { name: "Apply and continue" });
    await waitFor(() => expect(applyBtn).toBeEnabled());

    await act(async () => {
      fireEvent.click(applyBtn);
    });
    await waitFor(() =>
      expect(mockReconfigureConversation).toHaveBeenCalledWith(
        "conv-failed-bg",
        expect.objectContaining({
          backgroundName: "透明场景",
          editorSession: expect.objectContaining({ background: "透明场景" }),
        }),
      ),
    );
  });
});
