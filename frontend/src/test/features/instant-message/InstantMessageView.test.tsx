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
  },
  messages: [
    {
      attachments: [],
      createdAt: new Date(2026, 5, 10, 21, 40).getTime(),
      id: "m1",
      messageType: "text",
      role: "assistant",
      sender: "Nanami",
      seq: 1,
      text: "Welcome back!",
      threadId: "im-nanami",
      voiceId: "voice-1",
    },
    {
      attachments: [],
      createdAt: new Date(2026, 5, 10, 21, 41).getTime(),
      id: "m2",
      messageType: "text",
      role: "user",
      sender: "Player",
      seq: 2,
      text: "Good evening!",
      threadId: "im-nanami",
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
  },
  messages: [
    {
      attachments: [],
      createdAt: new Date(2026, 5, 10, 20, 10).getTime(),
      id: "a1",
      messageType: "text",
      role: "assistant",
      sender: "Alice",
      seq: 1,
      text: "See you tomorrow",
      threadId: "im-alice",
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
          attachments: [],
          createdAt: Date.now(),
          id: "m-reply",
          messageType: "text",
          role: "assistant",
          sender: "Nanami",
          seq: 4,
          text: `Echo: ${input.text}`,
          threadId: "im-nanami",
        },
      ],
      incomingCall: null,
      recalledMemoryCount: 1,
      thread: { ...nanamiThread, lastPreview: `Echo: ${input.text}` },
      userMessage: {
        attachments: [],
        createdAt: Date.now(),
        id: "m-user",
        messageType: "text",
        role: "user",
        sender: "Player",
        seq: 3,
        text: input.text,
        threadId: "im-nanami",
      },
    }));
    mocks.reroll.mockResolvedValue({
      appendedMessages: [
        {
          attachments: [],
          createdAt: Date.now(),
          id: "m-reroll",
          messageType: "text",
          role: "assistant",
          sender: "Nanami",
          seq: 2,
          text: "Alternate reply",
          threadId: "im-nanami",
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
    expect(screen.getByRole("button", { name: "Template: Daily Chat" })).toBeVisible();
    expect(screen.getByText("Shared memory")).toBeVisible();
    expect(screen.getByRole("button", { name: "Voice call (continuous ASR)" })).toBeEnabled();

    await waitFor(() => expect(mocks.warmupVoice).toHaveBeenCalledTimes(1));

    // Search & filter left threads
    const search = screen.getByRole("searchbox", { name: "Search" });
    fireEvent.change(search, { target: { value: "Alice" } });
    expect(screen.queryByRole("option", { name: /Nanami/ })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Alice/ })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("option", { name: /Nanami/ })).toBeVisible();

    // Switching threads immediately switches messages and bound template context with zero boot step
    fireEvent.click(screen.getByRole("option", { name: /Alice/ }));
    expect(await screen.findByRole("button", { name: "Template: Sci-Fi Mode" })).toBeVisible();
    expect(screen.getAllByText("See you tomorrow").length).toBeGreaterThanOrEqual(2);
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
        expect.objectContaining({ attachments: [], text: "Hello via Enter" }),
      ),
    );
    expect((await screen.findAllByText("Echo: Hello via Enter")).length).toBeGreaterThanOrEqual(1);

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

    // Switch template right from thread settings dialog
    fireEvent.click(screen.getByRole("button", { name: "Template: Daily Chat" }));
    const editDialog = screen.getByRole("dialog", { name: "Edit chat & template context" });
    fireEvent.click(within(editDialog).getByRole("combobox", { name: "Prompt template (auto-loaded on switch)" }));
    fireEvent.click(screen.getByRole("option", { name: "Sci-Fi Mode" }));
    fireEvent.click(within(editDialog).getByRole("button", { name: "Save settings" }));
    await waitFor(() =>
      expect(mocks.updateThread).toHaveBeenCalledWith(
        "im-nanami",
        expect.objectContaining({ templateId: "tpl-sci", templateName: "Sci-Fi Mode" }),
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
});
