import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { InstantMessageView } from "../../../features/instant-message";
import { I18nProvider } from "../../../shared/i18n";
import type { Character, ImThreadDetail, ImThreadSummary } from "../../../shared/platform/types";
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

const nanamiChar = {
  avatar_type: "static",
  avatars: {},
  color: "#ff99aa",
  emotion_tags: "",
  name: "Nanami",
  setting: "Kind",
  sprite_prefix: "",
  sprite_scale: 1,
  sprites: [],
} as unknown as Character;

const aliceChar = {
  avatar_type: "static",
  avatars: {},
  color: "#99aaff",
  emotion_tags: "",
  name: "Alice",
  setting: "Calm",
  sprite_prefix: "",
  sprite_scale: 1,
  sprites: [],
} as unknown as Character;

const thread1: ImThreadSummary = {
  characters: ["Nanami"],
  chatType: "dm",
  createdAt: 1000,
  id: "im-1",
  lastMessageAt: 2000,
  lastPreview: "Hi",
  memoryEnabled: true,
  playerCharacter: "Player",
  proactiveAllowCalls: true,
  proactiveEnabled: false,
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

const thread2: ImThreadSummary = {
  ...thread1,
  characters: ["Alice"],
  id: "im-2",
  lastMessageAt: 1500,
  lastPreview: "Hey",
  title: "Alice",
  updatedAt: 1500,
};

function makeDetail(thread: ImThreadSummary): ImThreadDetail {
  return {
    context: {
      defaultBackgroundPath: "",
      hasCustomSystemPrompt: false,
      sharedMemoryAvailable: false,
      sharedMemoryStatus: "idle",
      templateId: "",
      templateName: "",
      templateScenario: "",
      ttsConfigured: false,
      ttsProvider: "",
    },
    messages: [],
    thread,
  };
}

function renderIm() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <I18nProvider language="en">
          <ToastProvider>
            <InstantMessageView />
          </ToastProvider>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("IM unfinished call finalization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    HTMLElement.prototype.scrollTo = vi.fn();
    mocks.listThreads.mockResolvedValue([thread1, thread2]);
    mocks.getThread.mockImplementation(async (id: string) => makeDetail(id === "im-2" ? thread2 : thread1));
    mocks.characters.mockResolvedValue([nanamiChar, aliceChar]);
    mocks.templates.mockResolvedValue([]);
    mocks.warmupVoice.mockResolvedValue({ configured: false, provider: "", started: false });
    mocks.recordCall.mockImplementation(async (id: string, input) => ({
      message: {
        altMessage: `[Shinsekai:call|${input.mode}|${input.outcome}|${input.durationSec}|${input.caller}]`,
        createdAt: Date.now(),
        detailType: "private",
        id: `call-${id}`,
        message: [
          {
            type: "shinsekai.call_record",
            data: {
              caller: input.caller,
              duration_sec: input.durationSec,
              mode: input.mode,
              outcome: input.outcome,
            },
          },
        ],
        role: "system",
        sender: input.caller,
        seq: 1,
        threadId: id,
        userId: input.caller,
      },
      thread: id === "im-2" ? thread2 : thread1,
    }));
    mocks.triggerProactive.mockResolvedValue({
      appendedMessages: [],
      incomingCall: null,
      recalledMemoryCount: 0,
      thread: thread1,
    });
  });

  it("persists an ended call record when switching threads during an active voice call", async () => {
    renderIm();
    const voiceBtn = await screen.findByRole("button", { name: "Voice call (continuous ASR)" });
    await waitFor(() => expect(voiceBtn).not.toBeDisabled());
    fireEvent.click(voiceBtn);

    await screen.findByRole("dialog", { name: "In voice call" });

    fireEvent.click(await screen.findByRole("option", { name: /Alice/ }));

    await waitFor(() =>
      expect(mocks.recordCall).toHaveBeenCalledWith(
        "im-1",
        expect.objectContaining({
          caller: "Nanami",
          durationSec: expect.any(Number),
          mode: "voice",
          outcome: "ended",
        }),
      ),
    );
    expect(mocks.recordCall).toHaveBeenCalledTimes(1);
    expect(mocks.recordCall.mock.calls[0][1].durationSec).toBeGreaterThanOrEqual(1);
  });

  it("persists a missed call record without decline reply when unmounting during a ringing invite", async () => {
    mocks.sendMessage.mockResolvedValue({
      appendedMessages: [],
      incomingCall: { caller: "Nanami", mode: "voice", reason: "Quick chat" },
      recalledMemoryCount: 0,
      thread: thread1,
      userMessage: {
        altMessage: "Call me?",
        createdAt: Date.now(),
        detailType: "private",
        id: "m-user-1",
        message: [{ type: "text", data: { text: "Call me?" } }],
        role: "user",
        sender: "Player",
        seq: 1,
        threadId: "im-1",
        userId: "Player",
      },
    });

    const view = renderIm();
    const composer = await screen.findByPlaceholderText("Type a message…");
    fireEvent.change(composer, { target: { value: "Call me?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await screen.findByRole("alertdialog", { name: /Incoming call from Nanami/ });
    view.unmount();

    await waitFor(() =>
      expect(mocks.recordCall).toHaveBeenCalledWith("im-1", {
        caller: "Nanami",
        durationSec: 0,
        mode: "voice",
        outcome: "missed",
      }),
    );
    expect(mocks.recordCall).toHaveBeenCalledTimes(1);
    expect(mocks.triggerProactive).not.toHaveBeenCalled();
  });
});
