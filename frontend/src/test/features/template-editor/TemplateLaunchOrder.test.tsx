import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TemplateEditorPage } from "../../../features/template-editor/TemplateEditorPage";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { sampleConfig } from "../../../shared/platform/sampleData";
import { ToastProvider } from "../../../shared/ui";

const mockLaunchChat = vi.fn();
const mockSaveTemplateSession = vi.fn();
const mockUseChatLaunchGuard = vi.fn();

vi.mock("../../../entities/background/repository", () => ({
  backgroundsQueryKey: ["backgrounds"],
  listBackgrounds: () => Promise.resolve([{ name: "默认房间" }]),
}));

vi.mock("../../../entities/character/repository", () => ({
  charactersQueryKey: ["characters"],
  ensureCharacterBriefs: () => Promise.resolve({ characters: [], generatedNames: [] }),
  listCharacters: () => Promise.resolve([{ color: "#66ccff", name: "Nanami" }]),
  saveCharacter: async (character: unknown) => character,
  uploadCharacterSprites: vi.fn(),
}));

vi.mock("../../../entities/chat/repository", () => ({
  chatQueryKey: ["chat"],
  conversationsQueryKey: ["chat", "conversations"],
  getConversationSession: () => Promise.resolve(null),
  getChatSnapshot: () => Promise.resolve({ dialogText: "", inputDraft: "", options: [], sprites: [], status: "idle" }),
  installMissingRuntimeDependency: () => Promise.resolve({ message: "installed" }),
  launchChat: (input: unknown) => mockLaunchChat(input),
  reconfigureConversation: vi.fn(),
}));

vi.mock("../../../features/chat-startup/useChatLaunchGuard", () => ({
  useChatLaunchGuard: () => mockUseChatLaunchGuard(),
}));

vi.mock("../../../entities/config/repository", () => ({
  configQueryKey: ["config"],
  getAppConfig: () => Promise.resolve(structuredClone(sampleConfig)),
  getMemoryStatus: () => Promise.resolve({ modelCached: true, status: "ready" }),
  saveSystemConfig: async () => sampleConfig.system_config,
}));

vi.mock("../../../entities/template/repository", () => ({
  dialogFormatsQueryKey: ["templates", "dialog-formats"],
  generateTemplate: vi.fn(),
  getTemplateSession: () => Promise.resolve(null),
  getUserPromptPresets: () => Promise.resolve({ groups: [], presets: [] }),
  listDialogFormats: () => Promise.resolve([{ id: "json_v1", label: "JSON", builtin: true }]),
  listTemplates: () =>
    Promise.resolve([
      {
        content: "Morning scene\n\nSystem rules",
        id: "opening",
        name: "Opening",
        path: "/templates/opening.txt",
        scenario: "Morning scene",
        system: "System rules",
        updatedAt: "now",
      },
    ]),
  saveTemplate: vi.fn(),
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
  showChatSurface: vi.fn(() => Promise.resolve()),
}));

const queryClients = new Set<QueryClient>();

function renderLaunchEditor(onLaunchStarted: () => void) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  queryClients.add(client);
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <I18nProvider language="en">
          <TemplateEditorPage createOnly onLaunchStarted={onLaunchStarted} />
        </I18nProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("Template launch request ordering", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    mockUseChatLaunchGuard.mockReturnValue({
      refreshRuntimeStatus: vi.fn(),
      runtimeClosing: false,
      runtimeLaunchDisabled: false,
      updateRuntimeStatusFromSnapshot: vi.fn(),
    });
  });

  afterEach(async () => {
    await act(async () => {
      cleanup();
      for (const client of queryClients) client.clear();
      queryClients.clear();
    });
  });

  it("saves the template session and starts launchChat before triggering onLaunchStarted", async () => {
    const events: string[] = [];
    let resolveSession!: (value: unknown) => void;
    let resolveLaunch!: (value: unknown) => void;

    mockSaveTemplateSession.mockImplementation(
      () =>
        new Promise((resolve) => {
          events.push("saveTemplateSession:start");
          resolveSession = (value) => {
            events.push("saveTemplateSession:end");
            resolve(value);
          };
        }),
    );
    mockLaunchChat.mockImplementation(
      () =>
        new Promise((resolve) => {
          events.push("launchChat:called");
          resolveLaunch = resolve;
        }),
    );
    const onLaunchStarted = vi.fn(() => {
      events.push("onLaunchStarted");
    });

    renderLaunchEditor(onLaunchStarted);
    await screen.findByDisplayValue("Opening");

    const launchButton = screen.getByRole("button", { name: "Create and start" });
    await waitFor(() => expect(launchButton).toBeEnabled());
    await act(async () => {
      fireEvent.click(launchButton);
    });

    await waitFor(() => expect(mockSaveTemplateSession).toHaveBeenCalledTimes(1));
    expect(mockLaunchChat).not.toHaveBeenCalled();
    expect(onLaunchStarted).not.toHaveBeenCalled();

    const savedSession = mockSaveTemplateSession.mock.calls[0]?.[0];
    await act(async () => {
      resolveSession(savedSession);
    });

    await waitFor(() => expect(onLaunchStarted).toHaveBeenCalledTimes(1));
    expect(events).toEqual([
      "saveTemplateSession:start",
      "saveTemplateSession:end",
      "launchChat:called",
      "onLaunchStarted",
    ]);

    await act(async () => {
      resolveLaunch({ dialogText: "launched" });
    });
  });

  it("does not invoke launchChat or onLaunchStarted when saving the session fails", async () => {
    mockSaveTemplateSession.mockRejectedValueOnce(new Error("save failed"));
    const onLaunchStarted = vi.fn();

    renderLaunchEditor(onLaunchStarted);
    await screen.findByDisplayValue("Opening");

    const launchButton = screen.getByRole("button", { name: "Create and start" });
    await waitFor(() => expect(launchButton).toBeEnabled());
    await act(async () => {
      fireEvent.click(launchButton);
    });

    await waitFor(() => expect(mockSaveTemplateSession).toHaveBeenCalledTimes(1));
    expect(mockLaunchChat).not.toHaveBeenCalled();
    expect(onLaunchStarted).not.toHaveBeenCalled();
  });
});
