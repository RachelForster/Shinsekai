import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InstantMessageView } from "../../../features/instant-message";
import { I18nProvider } from "../../../shared/i18n";
import * as platformModule from "../../../shared/platform/platform";
import type { FilesPlatform, ImThreadDetail, ImThreadSummary, ShinsekaiPlatform } from "../../../shared/platform/types";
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

const thread: ImThreadSummary = {
  characters: ["Nanami"],
  chatType: "dm",
  createdAt: 1000,
  id: "im-shot",
  lastMessageAt: 1000,
  lastPreview: "Hi",
  memoryEnabled: true,
  playerCharacter: "Player",
  proactiveAllowCalls: false,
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

describe("IM RegionScreenshotDialog reuse", () => {
  const origMediaDevices = navigator.mediaDevices;
  const origCreateObjectUrl = URL.createObjectURL;
  const origRevokeObjectUrl = URL.revokeObjectURL;

  beforeEach(() => {
    vi.clearAllMocks();
    HTMLElement.prototype.scrollTo = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:im-shot") });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () =>
        ({
          drawImage: vi.fn(),
          getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(64 * 64 * 4).fill(180) })),
        }) as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb, mime) =>
      cb(new Blob(["cropped-png"], { type: mime || "image/png" })),
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,aGVsbG8=");
    mocks.listThreads.mockResolvedValue([thread]);
    mocks.getThread.mockResolvedValue(detail);
    mocks.characters.mockResolvedValue([]);
    mocks.templates.mockResolvedValue([]);
    mocks.warmupVoice.mockResolvedValue({ configured: false, provider: "", started: false });
    mocks.uploadAttachments.mockResolvedValue([{ kind: "image", name: "shot.png", path: "/tmp/shot.png" }]);
  });

  afterEach(() => {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: origMediaDevices });
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: origCreateObjectUrl });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: origRevokeObjectUrl });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("opens RegionScreenshotDialog using platform captureScreen instead of raw getDisplayMedia and uploads result", async () => {
    class StubImage {
      naturalHeight = 720;
      naturalWidth = 1280;
      onerror: null | (() => void) = null;
      onload: null | (() => void) = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", StubImage as unknown as typeof Image);
    const getDisplayMedia = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getDisplayMedia } });
    const basePlatform = platformModule.getPlatform();
    const captureScreen = vi.fn().mockResolvedValue(new Blob(["png"], { type: "image/png" }));
    vi.spyOn(platformModule, "getPlatform").mockReturnValue({
      ...basePlatform,
      files: { ...basePlatform.files, captureScreen } as FilesPlatform,
    } as ShinsekaiPlatform);

    renderIm();
    const shotBtn = await screen.findByRole("button", { name: "Capture screenshot" });
    await waitFor(() => expect(shotBtn).not.toBeDisabled());
    fireEvent.click(shotBtn);

    const dialog = await screen.findByRole("dialog", { name: "Region screenshot" });
    expect(dialog).toHaveClass("region-screenshot-overlay");
    const selector = await screen.findByRole("group", { name: "Rectangular screenshot selection area" });
    expect(captureScreen).toHaveBeenCalledTimes(1);
    expect(getDisplayMedia).not.toHaveBeenCalled();
    Object.defineProperty(selector, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ bottom: 360, height: 360, left: 0, right: 640, top: 0, width: 640, x: 0, y: 0 }) as DOMRect,
    });
    const dispatchPointer = (type: string, init: PointerEventInit) => {
      const ev = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent;
      Object.assign(ev, { button: 0, pointerId: 1, ...init });
      fireEvent(selector, ev);
    };
    dispatchPointer("pointerdown", { clientX: 80, clientY: 60 });
    dispatchPointer("pointermove", { clientX: 400, clientY: 240 });
    dispatchPointer("pointerup", { clientX: 400, clientY: 240 });

    fireEvent.click(screen.getByRole("button", { name: "Use screenshot" }));
    await waitFor(() => expect(mocks.uploadAttachments).toHaveBeenCalledTimes(1));
  });
});
