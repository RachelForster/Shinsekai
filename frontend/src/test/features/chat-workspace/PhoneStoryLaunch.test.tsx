import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConversationLibrary } from "../../../features/chat-workspace/ConversationLibrary";
import { setMobileAccessPreference } from "../../../features/mobile-access/useMobileAccessPreference";
import { I18nProvider } from "../../../shared/i18n";
import { ToastProvider } from "../../../shared/ui";
import { stubViewport } from "./viewport";

const mocks = vi.hoisted(() => ({
  current: vi.fn(),
  launch: vi.fn(),
  list: vi.fn(),
  prepare: vi.fn(),
  prepareStory: vi.fn(),
  show: vi.fn(),
  snapshot: vi.fn(),
  startStory: vi.fn(),
  status: vi.fn(),
}));
vi.mock("../../../entities/chat/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/chat/repository")>()),
  getChatObserverSnapshot: mocks.snapshot,
  getChatRuntimeStatus: mocks.status,
  getChatSnapshot: mocks.snapshot,
  getCurrentConversation: mocks.current,
  launchChat: mocks.launch,
  listConversations: mocks.list,
  prepareConversation: mocks.prepare,
}));
vi.mock("../../../entities/character/repository", () => ({
  charactersQueryKey: ["characters"],
  listCharacters: async () => [],
}));
vi.mock("../../../entities/story/repository", () => ({
  prepareStoryLaunch: mocks.prepareStory,
  startStorySession: mocks.startStory,
  storyLibraryQueryKey: ["story-library"],
}));
vi.mock("../../../shared/desktop/chatWindow", () => ({ showChatSurface: mocks.show }));
vi.mock("../../../features/chat-startup/ChatInitializationDialog", () => ({ ChatInitializationDialog: () => null }));

const story = {
  characters: ["Alice"],
  hasSettings: true,
  historyPath: "/saved/harbour",
  id: "harbour",
  kind: "story",
  preview: "The lamps are out.",
  storyPath: "story/harbour.json",
  title: "The harbour",
  updatedAt: 1000,
};
const mobileAccess = {
  enabled: true,
  host: "192.168.1.20",
  httpPort: 8789,
  qrCodeDataUrl: "data:image/png;base64,dGVzdA==",
  url: "http://192.168.1.20:8789/",
  websocketPort: 8790,
  websocketUrl: "ws://192.168.1.20:8790/ws",
};

/** The chat runs from the moment it is launched, before its story is attached. */
function launchSucceeds(snapshot: Record<string, unknown>) {
  mocks.launch.mockImplementation(async () => {
    mocks.status.mockResolvedValue({ state: "running" });
    mocks.snapshot.mockResolvedValue(snapshot);
    return snapshot;
  });
}

function renderPhoneHome() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nProvider language="en">
        <MemoryRouter>
          <ToastProvider>
            <ConversationLibrary onCreate={vi.fn()} onEdit={vi.fn()} />
          </ToastProvider>
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("continuing a story chat from the phone's chats home", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    stubViewport(true);
    mocks.current.mockResolvedValue(story);
    mocks.list.mockResolvedValue([story]);
    mocks.prepare.mockResolvedValue({ characters: ["Alice"], historyPath: "/saved/harbour" });
    mocks.prepareStory.mockResolvedValue({ scenario: "The harbour at night" });
    mocks.startStory.mockResolvedValue({});
    mocks.status.mockResolvedValue({ state: "idle" });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows why the story was not attached, although the chat already counts as running", async () => {
    launchSucceeds({ chatProcessRunning: true, sessionId: "runtime-harbour" });
    mocks.startStory.mockRejectedValue(new Error("The story file cannot be read."));
    renderPhoneHome();

    const continueButton = await screen.findByRole("button", { name: "Continue chat" });
    await waitFor(() => expect(continueButton).toBeEnabled());
    fireEvent.click(continueButton);

    expect(await screen.findByText("The story file cannot be read.")).toBeVisible();
    expect(await screen.findByText("In progress")).toBeVisible();
    expect(mocks.startStory).toHaveBeenCalledWith("story/harbour.json");
    expect(mocks.show).not.toHaveBeenCalled();
  });

  it("keeps the QR code on screen when the story starts with phone access on", async () => {
    setMobileAccessPreference(true);
    launchSucceeds({ chatProcessRunning: true, mobileAccess, sessionId: "runtime-harbour" });
    renderPhoneHome();

    const row = within(await screen.findByRole("listitem")).getAllByRole("button")[0];
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue chat" })).toBeEnabled());
    fireEvent.click(row);

    expect(await screen.findByRole("dialog", { name: "Mobile access is ready" })).toBeVisible();
    expect(await screen.findByText("In progress")).toBeVisible();
    expect(screen.getByRole("dialog", { name: "Mobile access is ready" })).toBeVisible();
    expect(mocks.launch).toHaveBeenCalledWith(
      expect.objectContaining({ scenario: "The harbour at night", storyPath: "story/harbour.json" }),
      expect.anything(),
    );
  });
});
