import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { InstantMessageView } from "../../../features/instant-message";
import { I18nProvider } from "../../../shared/i18n";
import type { ImThreadDetail, ImThreadSummary, TemplateSummary } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

const mocks = vi.hoisted(() => ({
  characters: vi.fn(),
  clearMessages: vi.fn(),
  createThread: vi.fn(),
  deleteThread: vi.fn(),
  forwardMessages: vi.fn(),
  getThread: vi.fn(),
  listThreads: vi.fn(),
  markVoiceRead: vi.fn(),
  recordCall: vi.fn(),
  reroll: vi.fn(),
  sendMessage: vi.fn(),
  templates: vi.fn(),
  transcribeAudio: vi.fn(),
  triggerProactive: vi.fn(),
  updateThread: vi.fn(),
  uploadAttachments: vi.fn(),
  warmupVoice: vi.fn(),
}));

vi.mock("../../../entities/im/repository", () => ({
  clearImMessages: mocks.clearMessages,
  createImThread: mocks.createThread,
  deleteImThread: mocks.deleteThread,
  forwardImMessages: mocks.forwardMessages,
  getImThread: mocks.getThread,
  imThreadDetailQueryKey: (id: string) => ["im", "threads", id],
  imThreadsQueryKey: ["im", "threads"],
  listImThreads: mocks.listThreads,
  markImVoiceRead: mocks.markVoiceRead,
  recordImCall: mocks.recordCall,
  rerollImLastTurn: mocks.reroll,
  resolveImVoiceUrl: (url?: string) => url ?? "",
  sendImMessage: mocks.sendMessage,
  transcribeImAudio: mocks.transcribeAudio,
  triggerImProactive: mocks.triggerProactive,
  updateImThread: mocks.updateThread,
  uploadImAttachments: mocks.uploadAttachments,
  warmupImVoice: mocks.warmupVoice,
}));

vi.mock("../../../entities/character/repository", () => ({
  charactersQueryKey: ["characters"],
  listCharacters: mocks.characters,
}));

vi.mock("../../../entities/template/repository", () => ({
  listTemplates: mocks.templates,
  templatesQueryKey: ["templates"],
}));

const nanamiThread: ImThreadSummary = {
  characters: ["Nanami"],
  chatType: "dm",
  createdAt: 1000,
  id: "im-nanami",
  lastMessageAt: 2000,
  lastPreview: "Welcome back!",
  playerCharacter: "Player",
  proactiveAllowCalls: true,
  memoryEnabled: true,
  proactiveEnabled: true,
  proactiveIntervalSec: 180,
  systemPrompt: "",
  templateId: "tpl-daily",
  templateName: "Daily Chat",
  title: "Nanami",
  topic: "After school",
  unreadCount: 0,
  updatedAt: 2000,
  voiceFrequency: "occasional",
};

const aliceThread: ImThreadSummary = {
  characters: ["Alice"],
  chatType: "dm",
  createdAt: 900,
  id: "im-alice",
  lastMessageAt: 1500,
  lastPreview: "See you tomorrow",
  playerCharacter: "Player",
  proactiveAllowCalls: false,
  memoryEnabled: true,
  proactiveEnabled: false,
  proactiveIntervalSec: 180,
  systemPrompt: "",
  templateId: "tpl-sci",
  templateName: "Sci-Fi Mode",
  title: "Alice",
  topic: "Space station",
  unreadCount: 1,
  updatedAt: 1500,
  voiceFrequency: "off",
};

const nanamiDetail: ImThreadDetail = {
  context: {
    hasCustomSystemPrompt: false,
    sharedMemoryAvailable: true,
    sharedMemoryStatus: "shared",
    templateId: "tpl-daily",
    templateName: "Daily Chat",
    templateScenario: "Casual walk home after class.",
    ttsConfigured: true,
    ttsProvider: "gpt_sovits",
    defaultBackgroundPath: "",
  },
  messages: [
    {
      altMessage: "Welcome back!",
      createdAt: new Date(2026, 5, 10, 21, 40).getTime(),
      detailType: "private",
      id: "m1",
      message: [
        { type: "text", data: { text: "Welcome back!" } },
        { type: "voice", data: { file_id: "voice-1" } },
      ],
      role: "assistant",
      sender: "Nanami",
      seq: 1,
      threadId: "im-nanami",
      userId: "Nanami",
    },
    {
      altMessage: "Good evening!",
      createdAt: new Date(2026, 5, 10, 21, 41).getTime(),
      detailType: "private",
      id: "m2",
      message: [{ type: "text", data: { text: "Good evening!" } }],
      role: "user",
      sender: "Player",
      seq: 2,
      threadId: "im-nanami",
      userId: "Player",
    },
  ],
  thread: nanamiThread,
};

const aliceDetail: ImThreadDetail = {
  context: {
    hasCustomSystemPrompt: false,
    sharedMemoryAvailable: true,
    sharedMemoryStatus: "shared",
    templateId: "tpl-sci",
    templateName: "Sci-Fi Mode",
    templateScenario: "Orbital relay check-in.",
    ttsConfigured: false,
    ttsProvider: "",
    defaultBackgroundPath: "",
  },
  messages: [
    {
      altMessage: "See you tomorrow",
      createdAt: new Date(2026, 5, 10, 20, 10).getTime(),
      detailType: "private",
      id: "a1",
      message: [{ type: "text", data: { text: "See you tomorrow" } }],
      role: "assistant",
      sender: "Alice",
      seq: 1,
      threadId: "im-alice",
      userId: "Alice",
    },
  ],
  thread: { ...aliceThread, unreadCount: 0 },
};

const templates: TemplateSummary[] = [
  { content: "Daily template", id: "tpl-daily", name: "Daily Chat", path: "/t/daily.txt", updatedAt: "now" },
  { content: "Sci-Fi template", id: "tpl-sci", name: "Sci-Fi Mode", path: "/t/sci.txt", updatedAt: "now" },
];

function renderView(onCloseTab = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <I18nProvider language="en">
          <ToastProvider>
            <InstantMessageView onCloseTab={onCloseTab} />
          </ToastProvider>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { onCloseTab };
}

describe("InstantMessageView (isolated IM backend)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();

    mocks.listThreads.mockResolvedValue([nanamiThread, aliceThread]);
    mocks.getThread.mockImplementation(async (id: string) => (id === "im-alice" ? aliceDetail : nanamiDetail));
    mocks.characters.mockResolvedValue([]);
    mocks.templates.mockResolvedValue(templates);
    mocks.warmupVoice.mockResolvedValue({ configured: true, provider: "gpt_sovits", started: true });
    mocks.sendMessage.mockImplementation(async (_threadId, input) => ({
      appendedMessages: [
        {
          altMessage: `Echo: ${input.text}`,
          createdAt: Date.now(),
          detailType: "private",
          id: "m-reply",
          message: [{ type: "text", data: { text: `Echo: ${input.text}` } }],
          role: "assistant",
          sender: "Nanami",
          seq: 4,
          threadId: "im-nanami",
          userId: "Nanami",
        },
      ],
      incomingCall: null,
      recalledMemoryCount: 1,
      thread: { ...nanamiThread, lastPreview: `Echo: ${input.text}` },
      userMessage: {
        altMessage: input.text,
        createdAt: Date.now(),
        detailType: "private",
        id: "m-user",
        message: input.message ?? [{ type: "text", data: { text: input.text ?? "" } }],
        role: "user",
        sender: "Player",
        seq: 3,
        threadId: "im-nanami",
        userId: "Player",
      },
    }));
    mocks.reroll.mockResolvedValue({
      appendedMessages: [
        {
          altMessage: "Alternate reply",
          createdAt: Date.now(),
          detailType: "private",
          id: "m-reroll",
          message: [{ type: "text", data: { text: "Alternate reply" } }],
          role: "assistant",
          sender: "Nanami",
          seq: 2,
          threadId: "im-nanami",
          userId: "Nanami",
        },
      ],
      incomingCall: null,
      recalledMemoryCount: 1,
      thread: nanamiThread,
    });
    mocks.clearMessages.mockResolvedValue({ ...nanamiDetail, messages: [] });
    mocks.updateThread.mockResolvedValue({
      ...nanamiDetail,
      context: { ...nanamiDetail.context, templateId: "tpl-sci", templateName: "Sci-Fi Mode" },
      thread: { ...nanamiThread, templateId: "tpl-sci", templateName: "Sci-Fi Mode" },
    });
    mocks.deleteThread.mockResolvedValue(undefined);
    HTMLElement.prototype.scrollTo = vi.fn();
  });

  it("auto-loads selected thread immediately, switches template context without starting, and warms TTS silently", async () => {
    renderView();
    expect(await screen.findByText("Welcome back!")).toBeVisible();
    expect(screen.getByText("Good evening!")).toBeVisible();
    // Header and sidebar stay clean like a friend chat — no template, memory, or TTS badges under the name
    expect(screen.queryByRole("button", { name: "Template: Daily Chat" })).not.toBeInTheDocument();
    expect(screen.queryByText("Shared memory")).not.toBeInTheDocument();
    expect(screen.queryByText(/Voice ready/)).not.toBeInTheDocument();
    expect(screen.queryByText("Daily Chat")).not.toBeInTheDocument();
    expect(screen.queryByText("Sci-Fi Mode")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Voice call (continuous ASR)" })).toBeEnabled();

    await waitFor(() => expect(mocks.warmupVoice).toHaveBeenCalledTimes(1));

    // Search & filter left threads
    const search = screen.getByRole("searchbox", { name: "Search" });
    fireEvent.change(search, { target: { value: "Alice" } });
    expect(screen.queryByRole("option", { name: /Nanami/ })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Alice/ })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("option", { name: /Nanami/ })).toBeVisible();

    // Switching threads immediately switches messages with zero boot step and clean empty-thread card
    fireEvent.click(screen.getByRole("option", { name: /Alice/ }));
    expect(await screen.findByRole("heading", { level: 2, name: "Alice" })).toBeVisible();
    await waitFor(() => expect(screen.getAllByText("See you tomorrow").length).toBeGreaterThanOrEqual(2));
    expect(screen.queryByText("Casual walk home after class.")).not.toBeInTheDocument();
  });

  it("supports Enter vs Ctrl+Enter send shortcut modes and submits directly to isolated IM API", async () => {
    renderView();
    await screen.findByText("Welcome back!");

    const textarea = screen.getByRole("textbox", { name: "Type a message…" });
    fireEvent.change(textarea, { target: { value: "Hello via Enter" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    await waitFor(() =>
      expect(mocks.sendMessage).toHaveBeenCalledWith(
        "im-nanami",
        expect.objectContaining({
          attachments: [],
          message: [{ type: "text", data: { text: "Hello via Enter" } }],
          text: "Hello via Enter",
        }),
      ),
    );
    expect((await screen.findAllByText("Echo: Hello via Enter", {}, { timeout: 3000 })).length).toBeGreaterThanOrEqual(
      1,
    );

    fireEvent.click(screen.getByRole("button", { name: "Send shortcut options" }));
    const menu = screen.getByRole("menu", { name: "Send shortcut options" });
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Press Ctrl+Enter to send" }));

    fireEvent.change(textarea, { target: { value: "Line 1" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(mocks.sendMessage).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(textarea, { ctrlKey: true, key: "Enter" });
    await waitFor(() =>
      expect(mocks.sendMessage).toHaveBeenCalledWith("im-nanami", expect.objectContaining({ text: "Line 1" })),
    );
  });

  it("supports Emoji insert, Thread Settings template switch, History revert, and Clear History", async () => {
    const { onCloseTab } = renderView();
    await screen.findByText("Welcome back!");

    // Emoji popover
    fireEvent.click(screen.getByRole("button", { name: "Emoji & quick replies" }));
    const emojiDialog = screen.getByRole("dialog", { name: "Emoji & quick replies" });
    fireEvent.click(within(emojiDialog).getByRole("button", { name: "(^_^)" }));
    expect(screen.getByRole("textbox", { name: "Type a message…" })).toHaveValue("(^_^)");

    // Switch template and toggle shared memory right from thread settings dialog
    fireEvent.click(screen.getByRole("button", { name: "More options" }));
    const moreMenu = screen.getByRole("dialog", { name: "Session controls" });
    expect(within(moreMenu).getByRole("checkbox", { name: "Shared memory" })).toBeChecked();
    fireEvent.click(within(moreMenu).getByRole("button", { name: "Edit chat & template context" }));
    const editDialog = screen.getByRole("dialog", { name: "Edit chat & template context" });
    expect(within(editDialog).getByRole("checkbox", { name: "Shared memory" })).toBeChecked();
    fireEvent.click(within(editDialog).getByRole("combobox", { name: "Prompt template (auto-loaded on switch)" }));
    fireEvent.click(screen.getByRole("option", { name: "Sci-Fi Mode" }));
    fireEvent.click(within(editDialog).getByRole("button", { name: "Save settings" }));
    await waitFor(() =>
      expect(mocks.updateThread).toHaveBeenCalledWith(
        "im-nanami",
        expect.objectContaining({ memoryEnabled: true, templateId: "tpl-sci", templateName: "Sci-Fi Mode" }),
      ),
    );

    // History dialog & revert before seq
    fireEvent.click(screen.getByRole("button", { name: "Chat history" }));
    const historyDialog = await screen.findByRole("dialog", { name: "Conversation history" });
    fireEvent.click(within(historyDialog).getByRole("button", { name: "Revert before this message" }));
    const revertDialog = screen.getByRole("dialog", { name: "Revert history" });
    fireEvent.click(within(revertDialog).getByRole("button", { name: "Revert" }));
    await waitFor(() => expect(mocks.clearMessages).toHaveBeenCalledWith("im-nanami", 1));
    fireEvent.click(within(historyDialog).getByRole("button", { name: "Close" }));

    // Clear history from More settings popover
    fireEvent.click(screen.getByRole("button", { name: "More options" }));
    const settingsDialog = screen.getByRole("dialog", { name: "Session controls" });
    fireEvent.click(within(settingsDialog).getByRole("button", { name: "Clear chat history" }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Clear history" })).getByRole("button", { name: "Clear" }),
    );
    await waitFor(() => expect(mocks.clearMessages).toHaveBeenCalledWith("im-nanami", undefined));

    // Close returns cleanly to workspace tab without end-session confirmation dialog
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onCloseTab).toHaveBeenCalledTimes(1);
  });

  it("staggers multi-bubble assistant replies with character-length delay and live typing indicator", async () => {
    const delayedSecondText = "Longer second reply arriving naturally after a typing pause";
    mocks.sendMessage.mockResolvedValueOnce({
      appendedMessages: [
        {
          altMessage: "Hi",
          createdAt: Date.now(),
          detailType: "private",
          id: "m-pace-1",
          message: [{ type: "text", data: { text: "Hi" } }],
          role: "assistant",
          sender: "Nanami",
          seq: 4,
          threadId: "im-nanami",
          userId: "Nanami",
        },
        {
          altMessage: delayedSecondText,
          createdAt: Date.now() + 1,
          detailType: "private",
          id: "m-pace-2",
          message: [{ type: "text", data: { text: delayedSecondText } }],
          role: "assistant",
          sender: "Nanami",
          seq: 5,
          threadId: "im-nanami",
          userId: "Nanami",
        },
      ],
      incomingCall: null,
      recalledMemoryCount: 1,
      thread: { ...nanamiThread, lastPreview: delayedSecondText },
      userMessage: {
        altMessage: "Knock knock",
        createdAt: Date.now(),
        detailType: "private",
        id: "m-pace-user",
        message: [{ type: "text", data: { text: "Knock knock" } }],
        role: "user",
        sender: "Player",
        seq: 3,
        threadId: "im-nanami",
        userId: "Player",
      },
    });

    renderView();
    await screen.findByText("Welcome back!");

    const textarea = screen.getByRole("textbox", { name: "Type a message…" });
    fireEvent.change(textarea, { target: { value: "Knock knock" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    await waitFor(() => expect(mocks.sendMessage).toHaveBeenCalledTimes(1));
    expect((await screen.findAllByText("Hi", {}, { timeout: 2000 })).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Knock knock").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(delayedSecondText)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Typing…")).toBeVisible();
    expect(screen.getByText("Typing…")).toBeVisible();

    expect((await screen.findAllByText(delayedSecondText, {}, { timeout: 5000 })).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByLabelText("Typing…")).not.toBeInTheDocument();
    expect(screen.queryByText("Typing…")).not.toBeInTheDocument();
  }, 10_000);

  it("supports silent character turns (appendedMessages: []) without error and allows follow-up messages", async () => {
    mocks.sendMessage.mockResolvedValueOnce({
      appendedMessages: [],
      incomingCall: null,
      recalledMemoryCount: 0,
      thread: { ...nanamiThread, lastPreview: "Goodnight" },
      userMessage: {
        altMessage: "Goodnight",
        createdAt: Date.now(),
        detailType: "private",
        id: "m-silent-user",
        message: [{ type: "text", data: { text: "Goodnight" } }],
        role: "user",
        sender: "Player",
        seq: 3,
        threadId: "im-nanami",
        userId: "Player",
      },
    });

    renderView();
    await screen.findByText("Welcome back!");

    const textarea = screen.getByRole("textbox", { name: "Type a message…" });
    fireEvent.change(textarea, { target: { value: "Goodnight" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    await waitFor(() => expect(mocks.sendMessage).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getAllByText("Goodnight").length).toBeGreaterThanOrEqual(1));
    expect(screen.queryByLabelText("Typing…")).not.toBeInTheDocument();
    expect(screen.queryByText("Operation failed")).not.toBeInTheDocument();

    fireEvent.change(textarea, { target: { value: "Morning!" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    await waitFor(() =>
      expect(mocks.sendMessage).toHaveBeenCalledWith("im-nanami", expect.objectContaining({ text: "Morning!" })),
    );
    expect((await screen.findAllByText("Echo: Morning!", {}, { timeout: 3000 })).length).toBeGreaterThanOrEqual(1);
  });
});
