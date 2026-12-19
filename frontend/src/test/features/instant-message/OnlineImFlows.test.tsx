import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { InstantMessageView } from "../../../features/instant-message";
import { I18nProvider } from "../../../shared/i18n";
import { createBrowserPreviewPlatform } from "../../../shared/platform/browserPreviewPlatform";
import type { Character, ImThreadDetail, ImThreadSummary, TemplateSummary } from "../../../shared/platform/types";
import { SELF_PERSONA_ID } from "../../../shared/playerCharacterOptions";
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

const testCharacters: Character[] = [
  {
    avatar_type: "static",
    avatars: {},
    character_setting: "",
    color: "#ff99aa",
    emotion_tags: "",
    name: "Nanami",
    pronunciation_map: {},
    speech_speed: 1,
    speech_volume: 1,
    sprite_prefix: "nanami",
    sprite_scale: 1,
    sprites: [{ path: "/sprites/nanami.png" }],
  },
  {
    avatar_type: "static",
    avatars: {},
    character_setting: "",
    color: "#99aaff",
    emotion_tags: "",
    name: "Alice",
    pronunciation_map: {},
    speech_speed: 1,
    speech_volume: 1,
    sprite_prefix: "alice",
    sprite_scale: 1,
    sprites: [{ path: "/sprites/alice.png" }],
  },
  {
    avatar_type: "static",
    avatars: {},
    character_setting: "",
    color: "#ffffff",
    emotion_tags: "",
    id: SELF_PERSONA_ID,
    name: "Player",
    pronunciation_map: {},
    speech_speed: 1,
    speech_volume: 1,
    sprite_prefix: "__self__",
    sprite_scale: 1,
    sprites: [],
  },
];

const testTemplates: TemplateSummary[] = [
  { content: "Weekend coffee template", id: "tpl-cafe", name: "Weekend Cafe", path: "/t/cafe.txt", updatedAt: "now" },
];

const groupThread: ImThreadSummary = {
  characters: ["Nanami", "Alice"],
  chatType: "group",
  createdAt: 1000,
  id: "im-group-1",
  lastMessageAt: 3000,
  lastPreview: "[Shinsekai:call|voice|ended|75|Nanami]",
  playerCharacter: "Player",
  proactiveAllowCalls: true,
  memoryEnabled: true,
  proactiveEnabled: true,
  proactiveIntervalSec: 180,
  systemPrompt: "",
  templateId: "tpl-cafe",
  templateName: "Weekend Cafe",
  title: "Weekend Group",
  topic: "Weekend hangout",
  unreadCount: 0,
  updatedAt: 3000,
  voiceFrequency: "occasional",
};

const groupDetail: ImThreadDetail = {
  context: {
    hasCustomSystemPrompt: false,
    sharedMemoryAvailable: true,
    sharedMemoryStatus: "shared",
    templateId: "tpl-cafe",
    templateName: "Weekend Cafe",
    templateScenario: "Weekend hangout at the cafe.",
    ttsConfigured: true,
    ttsProvider: "gpt_sovits",
    defaultBackgroundPath: "",
  },
  messages: [
    {
      altMessage: "Hey, sending a quick voice note!",
      createdAt: new Date(2026, 5, 10, 21, 0).getTime(),
      detailType: "group",
      id: "v1",
      message: [
        {
          type: "voice",
          data: {
            duration_ms: 5600,
            file_id: "preview-voice-1",
            read: false,
            text: "Hey, sending a quick voice note!",
            url: "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
          },
        },
      ],
      role: "assistant",
      sender: "Nanami",
      seq: 1,
      threadId: "im-group-1",
      userId: "Nanami",
    },
    {
      altMessage: "@Alice let's meet at 3pm",
      createdAt: new Date(2026, 5, 10, 21, 0, 30).getTime(),
      detailType: "group",
      id: "m-mention",
      message: [
        { type: "mention", data: { user_id: "Alice" } },
        { type: "text", data: { text: " let's meet at 3pm" } },
      ],
      role: "assistant",
      sender: "Nanami",
      seq: 2,
      threadId: "im-group-1",
      userId: "Nanami",
    },
    {
      altMessage: "[Shinsekai:call|voice|ended|75|Nanami]",
      createdAt: new Date(2026, 5, 10, 21, 1).getTime(),
      detailType: "group",
      id: "c1",
      message: [
        {
          type: "shinsekai.call_record",
          data: { caller: "Nanami", duration_sec: 75, mode: "voice", outcome: "ended" },
        },
      ],
      role: "system",
      sender: "Nanami",
      seq: 3,
      threadId: "im-group-1",
      userId: "Nanami",
    },
  ],
  thread: groupThread,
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

describe("Online IM flows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();

    mocks.listThreads.mockResolvedValue([groupThread]);
    mocks.getThread.mockResolvedValue(groupDetail);
    mocks.characters.mockResolvedValue(testCharacters);
    mocks.templates.mockResolvedValue(testTemplates);
    mocks.warmupVoice.mockResolvedValue({ configured: true, provider: "gpt_sovits", started: true });
    mocks.markVoiceRead.mockImplementation(async () => ({
      ...groupDetail.messages[0],
      message: [
        {
          type: "voice",
          data: {
            duration_ms: 5600,
            file_id: "preview-voice-1",
            read: true,
            text: "Hey, sending a quick voice note!",
            url: "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
          },
        },
      ],
    }));
    mocks.createThread.mockResolvedValue(groupDetail);
    mocks.updateThread.mockResolvedValue(groupDetail);
    mocks.recordCall.mockImplementation(async (_id, input) => ({
      message: {
        altMessage: `[Shinsekai:call|${input.mode}|${input.outcome}|${input.durationSec}|${input.caller || "Nanami"}]`,
        createdAt: Date.now(),
        detailType: "group",
        id: "call-end-1",
        message: [
          {
            type: "shinsekai.call_record",
            data: {
              caller: input.caller || "Nanami",
              duration_sec: input.durationSec,
              mode: input.mode,
              outcome: input.outcome,
            },
          },
        ],
        role: "system",
        sender: input.caller || "Nanami",
        seq: 5,
        threadId: "im-group-1",
        userId: input.caller || "Nanami",
      },
      thread: groupThread,
    }));
    mocks.triggerProactive.mockImplementation(async (_id, options) => {
      if (options?.acceptedCallMode) {
        return {
          appendedMessages: [
            {
              altMessage: "Glad you picked up!",
              createdAt: Date.now(),
              detailType: "group",
              id: "call-hello-1",
              message: [{ type: "text", data: { text: "Glad you picked up!" } }],
              role: "assistant",
              sender: "Nanami",
              seq: 4,
              threadId: "im-group-1",
              userId: "Nanami",
            },
          ],
          recalledMemoryCount: 1,
          thread: groupThread,
        };
      }
      return {
        appendedMessages: [],
        incomingCall: { caller: "Nanami", mode: "voice", reason: "Want to hear your voice" },
        recalledMemoryCount: 1,
        thread: groupThread,
      };
    });
    vi.spyOn(window.HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(window.HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
    HTMLElement.prototype.scrollTo = vi.fn();
  });

  it("renders group composite avatar, QQ voice bubble transcript toggle, mark-read, and call records", async () => {
    renderIm();

    expect(await screen.findByText("Group · 2")).toBeVisible();
    expect(document.querySelector(".im-sidebar__group-avatar")).toBeInTheDocument();

    expect(await screen.findByText('6"')).toBeVisible();
    expect(screen.getByText("@Alice")).toBeVisible();
    expect(screen.getAllByText("Voice call · 01:15").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByLabelText("Unread voice note")).toBeInTheDocument();
    expect(screen.queryByText("Hey, sending a quick voice note!")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Transcript" }));
    expect(screen.getByText("Hey, sending a quick voice note!")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Voice message, 6 seconds" }));
    await waitFor(() => expect(mocks.markVoiceRead).toHaveBeenCalledWith("im-group-1", "v1"));
    expect(screen.queryByLabelText("Unread voice note")).not.toBeInTheDocument();
  });

  it("opens minimal friend-chat Quick Create dialog and creates an isolated Group Chat with memory enabled", async () => {
    renderIm();
    await screen.findByText("Group · 2");

    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    const dialog = screen.getByRole("dialog", { name: "New instant message chat" });

    expect(within(dialog).queryByRole("button", { name: "Player" })).not.toBeInTheDocument();
    // Advanced template, topic, system prompt, voice frequency, and proactive controls stay hidden in Quick Create
    expect(
      within(dialog).queryByRole("combobox", { name: "Prompt template (auto-loaded on switch)" }),
    ).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Chat title (optional)")).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Context / topic (optional)")).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Custom system prompt (optional)")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Manage prompt templates…" })).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("radio", { name: /Group chat/ }));
    expect(within(dialog).getByText("Select at least 2 characters for a group")).toBeVisible();

    fireEvent.click(within(dialog).getByRole("button", { name: "Alice" }));
    fireEvent.change(within(dialog).getByLabelText("Chat title (optional)"), { target: { value: "Study Room" } });

    fireEvent.click(within(dialog).getByRole("button", { name: "Start chatting" }));
    await waitFor(() =>
      expect(mocks.createThread).toHaveBeenCalledWith(
        expect.objectContaining({
          characters: ["Nanami", "Alice"],
          chatType: "group",
          memoryEnabled: true,
          playerCharacter: "Player",
          systemPrompt: "",
          templateId: "",
          templateName: "",
          title: "Study Room",
          topic: "",
          voiceFrequency: "occasional",
        }),
      ),
    );
  });

  it("handles proactive incoming call invite, accept, minimize, mode switch, and hangup with isolated IM call record", async () => {
    renderIm();
    await screen.findByText('6"');

    // Open More options, adjust voice frequency, and trigger proactive ping -> incoming call
    fireEvent.click(screen.getByRole("button", { name: "More options" }));
    const settings = screen.getByRole("dialog", { name: "Session controls" });
    fireEvent.click(within(settings).getByRole("radio", { name: "Frequent" }));
    await waitFor(() => expect(mocks.updateThread).toHaveBeenCalledWith("im-group-1", { voiceFrequency: "frequent" }));
    fireEvent.click(within(settings).getByRole("button", { name: "Trigger proactive ping now" }));

    const ringDialog = await screen.findByRole("alertdialog", { name: /Incoming call from Nanami/ });
    expect(ringDialog).toBeVisible();
    expect(within(ringDialog).getByText(/Want to hear your voice/)).toBeVisible();

    fireEvent.click(within(ringDialog).getByRole("button", { name: "Accept" }));
    await waitFor(() =>
      expect(mocks.triggerProactive).toHaveBeenCalledWith("im-group-1", {
        acceptedCallMode: "voice",
        acceptedCaller: "Nanami",
      }),
    );

    const callOverlay = await screen.findByRole("dialog", { name: "In voice call" });
    expect(callOverlay).toBeVisible();

    // Minimize -> Expand
    fireEvent.click(within(callOverlay).getByRole("button", { name: "Minimize" }));
    expect(screen.getByRole("button", { name: "Expand call" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Expand call" }));

    // Switch Voice -> Video -> Hangup
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "In voice call" })).getByRole("button", { name: "Switch to video" }),
    );
    const videoOverlay = await screen.findByRole("dialog", { name: "In video call" });
    fireEvent.click(within(videoOverlay).getByRole("button", { name: "Hang up" }));

    await waitFor(() =>
      expect(mocks.recordCall).toHaveBeenCalledWith(
        "im-group-1",
        expect.objectContaining({ caller: "Nanami", mode: "video", outcome: "ended" }),
      ),
    );
  });

  it("isolates createBrowserPreviewPlatform().im from normal conversations and supports template switching", async () => {
    const platform = createBrowserPreviewPlatform();
    const normalConvs = await platform.chat.listConversations();
    const imThreads = await platform.im.listThreads();
    expect(imThreads.length).toBeGreaterThanOrEqual(2);
    expect(normalConvs.some((c) => imThreads.some((t) => t.id === c.id))).toBe(false);

    const created = await platform.im.createThread({
      characters: ["Nanami"],
      templateId: "default",
      title: "Preview Template Thread",
      voiceFrequency: "frequent",
    });
    expect(created.context.templateId).toBe("default");
    expect(created.context.templateName).toBeTruthy();
    expect(created.thread.memoryEnabled).toBe(true);
    expect(created.context.sharedMemoryAvailable).toBe(true);
    expect(created.context.sharedMemoryStatus).toBe("shared");

    const sent = await platform.im.sendMessage(created.thread.id, { text: "Check voice" });
    expect(sent.appendedMessages[0].message[0].type).toBe("voice");
    if (sent.appendedMessages[0].message[0].type === "voice") {
      expect(sent.appendedMessages[0].message[0].data.url).toMatch(/^data:audio\/wav;base64,/);
    }

    const recorded = await platform.im.recordCall(created.thread.id, {
      caller: "Nanami",
      durationSec: 45,
      mode: "video",
      outcome: "ended",
    });
    expect(recorded.message.message[0]).toEqual({
      type: "shinsekai.call_record",
      data: { caller: "Nanami", duration_sec: 45, mode: "video", outcome: "ended" },
    });
    expect(recorded.message.altMessage).toBe("[Shinsekai:call|video|ended|45|Nanami]");
  });
});
