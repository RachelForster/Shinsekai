import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { InstantMessageView } from "../../../features/instant-message";
import { I18nProvider } from "../../../shared/i18n";
import { createBrowserPreviewPlatform } from "../../../shared/platform/browserPreviewPlatform";
import type { ImThreadDetail, ImThreadSummary } from "../../../shared/platform/types";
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
  lastPreview: "Second line",
  memoryEnabled: true,
  playerCharacter: "Player",
  proactiveAllowCalls: true,
  proactiveEnabled: true,
  proactiveIntervalSec: 180,
  systemPrompt: "",
  templateId: "",
  templateName: "",
  title: "Nanami",
  topic: "",
  unreadCount: 0,
  updatedAt: 2000,
  voiceFrequency: "off",
};

const aliceThread: ImThreadSummary = {
  ...nanamiThread,
  characters: ["Alice"],
  id: "im-alice",
  lastPreview: "Alice here",
  title: "Alice",
};

const nanamiDetail: ImThreadDetail = {
  context: {
    hasCustomSystemPrompt: false,
    sharedMemoryAvailable: true,
    sharedMemoryStatus: "ready",
    templateId: "",
    templateName: "",
    templateScenario: "",
    ttsConfigured: false,
    ttsProvider: "",
    defaultBackgroundPath: "",
  },
  messages: [
    {
      altMessage: "First line",
      createdAt: new Date(2026, 5, 10, 21, 0).getTime(),
      detailType: "private",
      id: "m1",
      message: [{ type: "text", data: { text: "First line" } }],
      role: "assistant",
      sender: "Nanami",
      seq: 1,
      threadId: "im-nanami",
      userId: "Nanami",
    },
    {
      altMessage: "Second line",
      createdAt: new Date(2026, 5, 10, 21, 1).getTime(),
      detailType: "private",
      id: "m2",
      message: [{ type: "text", data: { text: "Second line" } }],
      role: "user",
      sender: "Player",
      seq: 2,
      threadId: "im-nanami",
      userId: "Player",
    },
  ],
  thread: nanamiThread,
};

function renderIm() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <I18nProvider language="en">
          <ToastProvider>
            <InstantMessageView onCloseTab={vi.fn()} />
          </ToastProvider>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("IM multi-select forwarding, declined call reply, and custom idle interval", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    HTMLElement.prototype.scrollTo = vi.fn();
    mocks.listThreads.mockResolvedValue([nanamiThread, aliceThread]);
    mocks.getThread.mockResolvedValue(nanamiDetail);
    mocks.characters.mockResolvedValue([]);
    mocks.templates.mockResolvedValue([]);
    mocks.warmupVoice.mockResolvedValue({ configured: false, provider: "", started: false });
    mocks.updateThread.mockImplementation(async (_id, patch) => ({
      ...nanamiDetail,
      thread: { ...nanamiThread, ...patch },
    }));
    mocks.forwardMessages.mockResolvedValue({
      appendedMessages: [],
      forwardedMessages: [],
      recalledMemoryCount: 0,
      thread: aliceThread,
    });
  });

  it("supports custom idle interval in seconds and minutes in session controls", async () => {
    renderIm();
    await screen.findByText("First line");

    fireEvent.click(screen.getByRole("button", { name: "More options" }));
    const popover = screen.getByRole("dialog", { name: "Session controls" });
    const input = within(popover).getByRole("spinbutton", { name: "Custom" });

    fireEvent.change(input, { target: { value: "25" } });
    fireEvent.click(within(popover).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(mocks.updateThread).toHaveBeenCalledWith("im-nanami", { proactiveIntervalSec: 1500 }));

    fireEvent.click(within(popover).getByRole("radio", { name: "sec" }));
    fireEvent.change(input, { target: { value: "45" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(mocks.updateThread).toHaveBeenCalledWith("im-nanami", { proactiveIntervalSec: 45 }));
  });

  it("enters multi-select mode, opens forward dialog, and forwards merged messages with comment", async () => {
    renderIm();
    await screen.findByText("First line");

    const selectBtns = screen.getAllByRole("button", { name: "Select messages" });
    fireEvent.click(selectBtns[0]);
    const bar = screen.getByRole("toolbar", { name: "Select messages" });
    expect(within(bar).getByText("1 selected")).toBeVisible();

    fireEvent.click(within(bar).getByRole("button", { name: "Merge & forward" }));
    const dialog = screen.getByRole("dialog", { name: "Merge & forward" });
    fireEvent.click(within(dialog).getByRole("button", { name: /Alice/ }));
    fireEvent.change(within(dialog).getByPlaceholderText("Add a note (optional)"), {
      target: { value: "Check this" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Forward (1)" }));

    await waitFor(() =>
      expect(mocks.forwardMessages).toHaveBeenCalledWith("im-alice", {
        comment: "Check this",
        messageIds: ["m1"],
        mode: "merged",
        sourceThreadId: "im-nanami",
      }),
    );
  });

  it("triggers a character reply after declining an incoming call", async () => {
    mocks.triggerProactive
      .mockResolvedValueOnce({
        appendedMessages: [],
        incomingCall: { caller: "Nanami", mode: "voice", reason: "Call?" },
        recalledMemoryCount: 0,
        thread: nanamiThread,
      })
      .mockResolvedValueOnce({
        appendedMessages: [
          {
            altMessage: "Busy? We can just text!",
            createdAt: Date.now(),
            detailType: "private",
            id: "m-decline-reply",
            message: [{ type: "text", data: { text: "Busy? We can just text!" } }],
            role: "assistant",
            sender: "Nanami",
            seq: 4,
            threadId: "im-nanami",
            userId: "Nanami",
          },
        ],
        incomingCall: null,
        recalledMemoryCount: 0,
        thread: { ...nanamiThread, lastPreview: "Busy? We can just text!" },
      });
    mocks.recordCall.mockResolvedValue({
      message: {
        altMessage: "[Shinsekai:call|voice|declined|0|Nanami]",
        createdAt: Date.now(),
        detailType: "private",
        id: "m-call-declined",
        message: [
          {
            type: "shinsekai.call_record",
            data: { caller: "Nanami", duration_sec: 0, mode: "voice", outcome: "declined" },
          },
        ],
        role: "system",
        sender: "Nanami",
        seq: 3,
        threadId: "im-nanami",
        userId: "Nanami",
      },
      thread: nanamiThread,
    });

    renderIm();
    await screen.findByText("First line");

    fireEvent.click(screen.getByRole("button", { name: "More options" }));
    fireEvent.click(screen.getByRole("button", { name: "Trigger proactive ping now" }));
    const ring = await screen.findByRole("alertdialog", { name: /Incoming call from Nanami/ });
    fireEvent.click(within(ring).getByRole("button", { name: "Decline" }));

    await waitFor(() =>
      expect(mocks.triggerProactive).toHaveBeenLastCalledWith("im-nanami", {
        declinedCallMode: "voice",
        declinedCaller: "Nanami",
      }),
    );
    await waitFor(() => expect(screen.getAllByText("Busy? We can just text!").length).toBeGreaterThanOrEqual(2), {
      timeout: 3000,
    });
  });

  it("supports forwardMessages and declinedCallMode in browser preview platform", async () => {
    const platform = createBrowserPreviewPlatform();
    const threads = await platform.im.listThreads();
    const src = await platform.im.getThread(threads[0].id);
    const dst = threads[1];

    const merged = await platform.im.forwardMessages(dst.id, {
      sourceThreadId: src.thread.id,
      messageIds: [src.messages[0].id],
      mode: "merged",
      comment: "Take a look",
    });
    expect(merged.forwardedMessages).toHaveLength(2);
    expect(merged.forwardedMessages[0].message[0].type).toBe("shinsekai.forward");
    expect(merged.appendedMessages).toHaveLength(1);

    const single = await platform.im.forwardMessages(dst.id, {
      sourceThreadId: src.thread.id,
      messageIds: [src.messages[0].id],
      mode: "single",
    });
    expect(single.forwardedMessages).toHaveLength(1);

    const declined = await platform.im.triggerProactive(src.thread.id, {
      declinedCallMode: "voice",
      declinedCaller: src.thread.characters[0],
    });
    expect(declined.appendedMessages).toHaveLength(1);
    expect(declined.appendedMessages[0].altMessage.length).toBeGreaterThan(0);

    // Secondary nested merge-forward preserves recursive forward item data
    const nested = await platform.im.forwardMessages(src.thread.id, {
      sourceThreadId: dst.id,
      messageIds: [merged.forwardedMessages[0].id],
      mode: "merged",
    });
    const outerSeg = nested.forwardedMessages[0].message[0];
    expect(outerSeg.type).toBe("shinsekai.forward");
    if (outerSeg.type === "shinsekai.forward") {
      expect(outerSeg.data.items[0].forward?.title).toBe(src.thread.title);
    }
  });

  it("renders nested forward cards with drill-down and back navigation", async () => {
    mocks.getThread.mockResolvedValue({
      ...nanamiDetail,
      messages: [
        {
          altMessage: "[Forward: Outer]",
          createdAt: new Date(2026, 5, 10, 21, 5).getTime(),
          detailType: "private",
          id: "m-nested-fwd",
          message: [
            {
              type: "shinsekai.forward",
              data: {
                title: "Outer",
                items: [
                  {
                    sender: "Player",
                    text: "[Forwarded chat: Inner] Inner: hello",
                    forward: {
                      title: "Inner",
                      items: [{ sender: "Nanami", text: "Deep inner line" }],
                    },
                  },
                ],
              },
            },
          ],
          role: "user",
          sender: "Player",
          seq: 1,
          threadId: "im-nanami",
          userId: "Player",
        },
      ],
    });

    renderIm();
    const outerCard = await screen.findByRole("button", { name: /Chat history of Outer/i });
    expect(within(outerCard).getByText(/\[Chat history of Inner\]/i)).toBeVisible();
    expect(within(outerCard).queryByText(/Forwarded chat:/i)).toBeNull();

    fireEvent.click(outerCard);
    const dialog = await screen.findByRole("dialog", { name: /Chat history of Outer/i });
    const innerCard = within(dialog).getByRole("button", { name: /Chat history of Inner/i });
    fireEvent.click(innerCard);

    expect(await within(dialog).findByText("Deep inner line")).toBeVisible();
    const backBtn = within(dialog).getByRole("button", { name: "Back" });
    fireEvent.click(backBtn);
    expect(await within(dialog).findByRole("button", { name: /Chat history of Inner/i })).toBeVisible();
  });

  it("returns focus to the composer textarea after sending a message", async () => {
    mocks.sendMessage.mockResolvedValue({
      appendedMessages: [],
      incomingCall: null,
      recalledMemoryCount: 0,
      thread: nanamiThread,
      userMessage: {
        altMessage: "Hello focus",
        createdAt: Date.now(),
        detailType: "private",
        id: "m-focus",
        message: [{ type: "text", data: { text: "Hello focus" } }],
        role: "user",
        sender: "Player",
        seq: 3,
        threadId: "im-nanami",
        userId: "Player",
      },
    });

    renderIm();
    await screen.findByText("First line");
    const textarea = screen.getByRole("textbox", { name: /Type a message/i });
    fireEvent.change(textarea, { target: { value: "Hello focus" } });
    const sendBtn = screen.getByRole("button", { name: "Send" });
    sendBtn.focus();
    fireEvent.click(sendBtn);

    await waitFor(() => expect(mocks.sendMessage).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.activeElement).toBe(textarea));
  });
});
