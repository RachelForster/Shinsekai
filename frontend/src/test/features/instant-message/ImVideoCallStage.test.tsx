import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  emotion_tags: "1:normal, 2:smile",
  name: "Nanami",
  setting: "Kind",
  sprite_prefix: "",
  sprite_scale: 1,
  sprites: [{ path: "/assets/n_normal.png" }, { path: "/assets/n_smile.png" }],
} as unknown as Character;

const thread: ImThreadSummary = {
  characters: ["Nanami"],
  chatType: "dm",
  createdAt: 1000,
  id: "im-video",
  lastMessageAt: 1000,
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
  updatedAt: 1000,
  voiceFrequency: "off",
};

const detail: ImThreadDetail = {
  context: {
    defaultBackgroundPath: "/assets/bg_day.png",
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

function renderIm() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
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

describe("IM embedded video-call stage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    HTMLElement.prototype.scrollTo = vi.fn();
    mocks.listThreads.mockResolvedValue([thread]);
    mocks.getThread.mockResolvedValue(detail);
    mocks.characters.mockResolvedValue([nanamiChar]);
    mocks.templates.mockResolvedValue([]);
    mocks.warmupVoice.mockResolvedValue({ configured: false, provider: "", started: false });
    mocks.triggerProactive.mockResolvedValue({
      appendedMessages: [],
      incomingCall: null,
      recalledMemoryCount: 0,
      thread,
    });
    mocks.sendMessage.mockResolvedValue({
      appendedMessages: [
        {
          altMessage: "Nice sunset!",
          createdAt: Date.now(),
          detailType: "private",
          id: "m-vid-reply",
          message: [
            { type: "text", data: { text: "Nice sunset!" } },
            {
              type: "shinsekai.stage_action",
              data: {
                background_path: "/assets/bg_sunset.png",
                background_transition: "fade",
                effect: {
                  ambient_key: "sakura",
                  ambient_layer: "front",
                  ambient_url: "/assets/sakura.png",
                  mode: "ambient",
                },
                motion: "nod",
                motion_duration_ms: 460,
                speaker: "Nanami",
                sprite_index: 1,
              },
            },
          ],
          role: "assistant",
          sender: "Nanami",
          seq: 2,
          threadId: "im-video",
          userId: "Nanami",
        },
      ],
      incomingCall: null,
      recalledMemoryCount: 0,
      thread,
      userMessage: {
        altMessage: "Look outside",
        createdAt: Date.now(),
        detailType: "private",
        id: "m-vid-user",
        message: [{ type: "text", data: { text: "Look outside" } }],
        role: "user",
        sender: "Player",
        seq: 1,
        threadId: "im-video",
        userId: "Player",
      },
    });
  });

  it("renders embedded stage layers and applies sprite, motion, background, and ambient directives", async () => {
    renderIm();
    const videoBtn = await screen.findByRole("button", { name: "Video call" });
    await waitFor(() => expect(videoBtn).not.toBeDisabled());
    fireEvent.click(videoBtn);

    const overlay = await screen.findByRole("dialog", { name: "In video call" });
    expect(overlay.querySelector(".im-call-stage")).not.toBeNull();
    expect(overlay.querySelector(".sprite-layer")).not.toBeNull();
    expect(overlay.querySelector(".chat-stage__background img")?.getAttribute("src")).toContain("bg_day.png");

    const quickInput = within(overlay).getByRole("textbox");
    fireEvent.change(quickInput, { target: { value: "Look outside" } });
    fireEvent.click(within(overlay).getByRole("button", { name: "Send" }));

    await waitFor(() =>
      expect(mocks.sendMessage).toHaveBeenCalledWith(
        "im-video",
        expect.objectContaining({ callMode: "video", text: "Look outside" }),
      ),
    );
    await waitFor(() => expect(within(overlay).getByText("Nice sunset!")).toBeVisible());
    await waitFor(() => expect(overlay.querySelector(".ambient-layer[data-layer='front']")).not.toBeNull());
    await waitFor(() => expect(overlay.querySelector(".sprite-motion-box")?.getAttribute("data-motion")).toBe("nod"));
    expect(overlay.querySelector(".chat-stage__background")?.innerHTML).toContain("bg_sunset.png");
    expect(overlay.querySelector(".sprite-layer")?.innerHTML).toContain("n_smile.png");
  });

  it("falls back to portraits when a sprite image fails to load", async () => {
    renderIm();
    const videoBtn = await screen.findByRole("button", { name: "Video call" });
    await waitFor(() => expect(videoBtn).not.toBeDisabled());
    fireEvent.click(videoBtn);

    const overlay = await screen.findByRole("dialog", { name: "In video call" });
    const spriteImg = overlay.querySelector(".sprite-layer img");
    expect(spriteImg).not.toBeNull();
    fireEvent.error(spriteImg!);

    await waitFor(() => expect(overlay.querySelector(".im-call-stage__fallback-portraits")).not.toBeNull());
    expect(
      within(overlay.querySelector(".im-call-stage__fallback-portraits") as HTMLElement).getByText("Nanami"),
    ).toBeVisible();
  });
});
