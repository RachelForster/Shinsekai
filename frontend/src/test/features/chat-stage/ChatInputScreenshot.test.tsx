/// <reference types="vitest/jsdom" />

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CSSProperties } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CHAT_ATTACHMENT_LIMIT } from "../../../features/chat-stage/attachments";
import { ChatStagePage } from "../../../features/chat-stage/ChatStagePage";
import {
  chatStageRuntimeConfigVersion,
  defaultChatStageRuntimeConfig,
} from "../../../features/chat-stage/runtimeConfig";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import * as platformModule from "../../../shared/platform/platform";
import { sampleChatSnapshot, sampleConfig } from "../../../shared/platform/sampleData";
import type {
  ChatAttachmentInput,
  ChatSnapshot,
  FilesPlatform,
  ShinsekaiPlatform,
} from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

const mocks = vi.hoisted(() => ({
  getAppConfig: vi.fn(),
  getChatHistory: vi.fn(),
  getChatHistoryVoice: vi.fn(),
  getChatReplay: vi.fn(),
  getChatSnapshot: vi.fn(),
  getChatTheme: vi.fn(),
  getPerceptionStatus: vi.fn(),
  ingestPerception: vi.fn(),
  sendChatCommand: vi.fn(),
  subscribeChatEvents: vi.fn(),
  uploadChatAttachments: vi.fn(),
}));

const themeContextMocks = vi.hoisted(() => ({
  optional: null as null | {
    resolved?: { typewriter: { cps: number } };
    style: CSSProperties;
  },
}));

vi.mock("../../../entities/chat/repository", () => ({
  closeChat: vi.fn().mockResolvedValue(undefined),
  getChatHistory: () => mocks.getChatHistory(),
  getChatHistoryVoice: (voiceId: string) => mocks.getChatHistoryVoice(voiceId),
  getChatReplay: (id: string) => mocks.getChatReplay(id),
  getChatSnapshot: () => mocks.getChatSnapshot(),
  getChatTheme: () => mocks.getChatTheme(),
  sendChatCommand: (command: unknown) => mocks.sendChatCommand(command),
  subscribeChatEvents: (listener: unknown) => mocks.subscribeChatEvents(listener),
  uploadChatAttachments: (files: File[]) => mocks.uploadChatAttachments(files),
}));

vi.mock("../../../entities/config/repository", () => ({
  getAppConfig: () => mocks.getAppConfig(),
}));

vi.mock("../../../entities/files/repository", () => ({
  browseFiles: vi.fn().mockResolvedValue({ cwd: "", entries: [] }),
  fileUrl: (path: string) => path,
}));

vi.mock("../../../entities/perception/repository", () => ({
  getPerceptionStatus: (options?: { probe?: boolean }) => mocks.getPerceptionStatus(options),
  ingestPerception: (payload: unknown) => mocks.ingestPerception(payload),
  installPerceptionDependencies: vi.fn(),
  startPerceptionLocalServer: vi.fn(),
  stopPerceptionLocalServer: vi.fn(),
}));

vi.mock("../../../features/chat-stage/theme/ChatThemeProvider", () => ({
  useOptionalChatTheme: () => themeContextMocks.optional,
}));

vi.mock("../../../shared/plugin/PluginSlot", () => ({
  PluginSlot: () => null,
}));

function makeDisplayStream() {
  const stop = vi.fn();
  const track = {
    addEventListener: vi.fn(),
    muted: false,
    onended: null as null | (() => void),
    readyState: "live",
    removeEventListener: vi.fn(),
    stop,
  };
  return {
    stop,
    stream: {
      getAudioTracks: () => [],
      getTracks: () => [track],
      getVideoTracks: () => [track],
    } as unknown as MediaStream,
    track,
  };
}

function dispatchPointer(
  target: Element,
  type: "pointerdown" | "pointermove" | "pointerup",
  options: { button?: number; clientX: number; clientY: number; pointerId: number },
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    button: options.button ?? 0,
    clientX: options.clientX,
    clientY: options.clientY,
  });
  Object.defineProperty(event, "pointerId", { value: options.pointerId });
  fireEvent(target, event);
}

function makeSnapshot(overrides: Partial<ChatSnapshot> = {}): ChatSnapshot {
  return {
    ...sampleChatSnapshot,
    dialogText: "Ready",
    ...overrides,
  };
}

function renderChatStage() {
  return render(
    <ToastProvider>
      <I18nProvider language="en">
        <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }} initialEntries={["/chat"]}>
          <ChatStagePage />
        </MemoryRouter>
      </I18nProvider>
    </ToastProvider>,
  );
}

describe("ChatStage input rectangular screenshot capture", () => {
  let origMediaDevices: MediaDevices | undefined;
  let origCreateObjectUrl: typeof URL.createObjectURL | undefined;
  let origRevokeObjectUrl: typeof URL.revokeObjectURL | undefined;

  beforeEach(() => {
    origMediaDevices = navigator.mediaDevices;
    origCreateObjectUrl = URL.createObjectURL;
    origRevokeObjectUrl = URL.revokeObjectURL;

    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => "blob:chat-screenshot"),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () =>
        ({
          drawImage: vi.fn(),
          getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(64 * 64 * 4).fill(180) })),
        }) as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb, mime) =>
      cb(new Blob(["png-bytes"], { type: mime || "image/png" })),
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,aGVsbG8=");
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    Object.defineProperty(HTMLVideoElement.prototype, "readyState", { configurable: true, get: () => 4 });
    Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { configurable: true, get: () => 1600 });
    Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", { configurable: true, get: () => 900 });

    const snapshot = makeSnapshot();
    mocks.getChatSnapshot.mockResolvedValue(snapshot);
    mocks.getChatHistory.mockResolvedValue(snapshot.historyEntries ?? []);
    mocks.getChatHistoryVoice.mockResolvedValue([]);
    mocks.getChatTheme.mockResolvedValue({} as never);
    mocks.getChatReplay.mockReturnValue(new Promise(() => {}));
    mocks.sendChatCommand.mockResolvedValue(undefined);
    mocks.subscribeChatEvents.mockReturnValue(() => {});
    mocks.getAppConfig.mockResolvedValue(sampleConfig);
    mocks.uploadChatAttachments.mockResolvedValue({ attachments: [] });
    mocks.ingestPerception.mockResolvedValue({ accepted: true, ok: true });
    mocks.getPerceptionStatus.mockResolvedValue({
      chatSessionActive: true,
      config: { baseUrl: "http://127.0.0.1:8091/v1", enabled: false, model: "Qwen/Qwen3-VL-2B-Instruct" },
      health: {
        baseUrl: "http://127.0.0.1:8091/v1",
        configuredModel: "Qwen/Qwen3-VL-2B-Instruct",
        modelPresent: true,
        models: ["Qwen/Qwen3-VL-2B-Instruct"],
        ok: true,
      },
      ingestUrl: "http://127.0.0.1:8787/api/perception/ingest",
      localServer: {
        baseUrl: "http://127.0.0.1:8091/v1",
        detectedPythonPath: "runtime/python.exe",
        error: "",
        logs: [],
        managed: false,
        model: "Qwen/Qwen3-VL-2B-Instruct",
        pid: null,
        pythonPath: "runtime/python.exe",
        running: true,
        starting: false,
        state: "running",
      },
      runtime: null,
    });
    themeContextMocks.optional = null;
  });

  afterEach(() => {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: origMediaDevices });
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: origCreateObjectUrl });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: origRevokeObjectUrl });
    window.localStorage.removeItem("shinsekai-chat-stage-runtime-config");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("captures full screen directly from pill + panel without getDisplayMedia, uploads it, and submits it", async () => {
    class StubImage {
      naturalHeight = 900;
      naturalWidth = 1600;
      onerror: null | (() => void) = null;
      onload: null | (() => void) = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", StubImage as unknown as typeof Image);
    const getDisplayMedia = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getDisplayMedia },
    });
    const basePlatform = platformModule.getPlatform();
    const captureScreen = vi.fn().mockResolvedValue(new Blob(["direct-png"], { type: "image/png" }));
    vi.spyOn(platformModule, "getPlatform").mockReturnValue({
      ...basePlatform,
      files: {
        ...basePlatform.files,
        captureScreen,
      } as FilesPlatform,
    } as ShinsekaiPlatform);
    themeContextMocks.optional = { style: { "--chat-input-layout": "pill" } as CSSProperties };
    mocks.uploadChatAttachments.mockResolvedValueOnce({
      attachments: [{ kind: "image", name: "region-snip.png", path: "D:/staged/region-snip.png" }],
    });

    renderChatStage();
    await screen.findByRole("textbox");

    fireEvent.click(screen.getByRole("button", { name: "More input actions" }));
    const panel = document.querySelector(".input-layer__panel") as HTMLElement;
    const trigger = within(panel).getByRole("button", { name: "Region screenshot" });
    fireEvent.click(trigger);

    const dialog = await screen.findByRole("dialog", { name: "Region screenshot" });
    expect(dialog).toHaveClass("region-screenshot-overlay");
    const selector = await screen.findByRole("group", { name: "Rectangular screenshot selection area" });
    expect(captureScreen).toHaveBeenCalledTimes(1);
    expect(getDisplayMedia).not.toHaveBeenCalled();
    Object.defineProperty(selector, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ bottom: 450, height: 450, left: 0, right: 800, top: 0, width: 800, x: 0, y: 0 }) as DOMRect,
    });

    dispatchPointer(selector, "pointerdown", { button: 0, clientX: 80, clientY: 90, pointerId: 1 });
    dispatchPointer(selector, "pointermove", { clientX: 480, clientY: 270, pointerId: 1 });
    dispatchPointer(selector, "pointerup", { clientX: 480, clientY: 270, pointerId: 1 });
    expect(screen.getByText("800 × 360")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Use screenshot" }));

    await waitFor(() => expect(mocks.uploadChatAttachments).toHaveBeenCalledTimes(1));
    const uploaded = mocks.uploadChatAttachments.mock.calls[0]?.[0] as File[];
    expect(uploaded).toHaveLength(1);
    expect(uploaded[0]?.type).toBe("image/png");
    expect(uploaded[0]?.name).toMatch(/^screenshot-\d{8}-\d{6}-\d{3}\.png$/);

    const attachmentChip = await screen.findByRole("button", { name: "Remove attachment region-snip.png" });
    expect(attachmentChip).toHaveAttribute("data-kind", "image");

    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(mocks.sendChatCommand).toHaveBeenCalledWith({
        payload: {
          attachments: [{ kind: "image", name: "region-snip.png", path: "D:/staged/region-snip.png" }],
          text: "",
        },
        type: "send-message",
      }),
    );
  });

  it("exposes Region screenshot in default input layout (2x2 stack) and stages full frame selection", async () => {
    const display = makeDisplayStream();
    const getDisplayMedia = vi.fn().mockResolvedValue(display.stream);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getDisplayMedia },
    });
    mocks.uploadChatAttachments.mockResolvedValueOnce({
      attachments: [{ kind: "image", name: "default-snip.png", path: "D:/staged/default-snip.png" }],
    });

    renderChatStage();
    await screen.findByRole("textbox");

    const stack = document.querySelector(".input-layer__attachment-stack");
    expect(stack).toHaveAttribute("data-action-count", "4");

    fireEvent.click(screen.getByRole("button", { name: "Region screenshot" }));
    expect(getDisplayMedia).toHaveBeenCalledTimes(1);
    await screen.findByRole("group", { name: "Rectangular screenshot selection area" });

    fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
    fireEvent.click(screen.getByRole("button", { name: "Use screenshot" }));

    expect(await screen.findByRole("button", { name: "Remove attachment default-snip.png" })).toBeInTheDocument();
    expect(mocks.uploadChatAttachments).toHaveBeenCalledTimes(1);
  });

  it("blocks opening screenshot when attachment limit is already reached", async () => {
    const getDisplayMedia = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getDisplayMedia },
    });
    const fullAttachments: ChatAttachmentInput[] = Array.from({ length: CHAT_ATTACHMENT_LIMIT }, (_, index) => ({
      kind: "image",
      name: `img-${index}.png`,
      path: `D:/staged/img-${index}.png`,
    }));
    const fullFiles = fullAttachments.map((item) => new File(["x"], item.name, { type: "image/png" }));
    mocks.uploadChatAttachments.mockResolvedValueOnce({ attachments: fullAttachments });

    renderChatStage();
    await screen.findByRole("textbox");
    fireEvent.drop(document.querySelector(".input-layer")!, {
      dataTransfer: { files: fullFiles, types: ["Files"] },
    });
    await screen.findByRole("button", { name: `Remove attachment img-${CHAT_ATTACHMENT_LIMIT - 1}.png` });

    fireEvent.click(screen.getByRole("button", { name: "Region screenshot" }));

    expect(screen.queryByRole("dialog", { name: "Region screenshot" })).not.toBeInTheDocument();
    expect(getDisplayMedia).not.toHaveBeenCalled();
    expect(
      await screen.findByText(`You can attach up to ${CHAT_ATTACHMENT_LIMIT} items to one message.`),
    ).toBeInTheDocument();
  });

  it("does not add Region screenshot or Take photo to the MiniAvatar + menu", async () => {
    window.localStorage.setItem(
      "shinsekai-chat-stage-runtime-config",
      JSON.stringify({
        ...defaultChatStageRuntimeConfig,
        miniAvatarMode: true,
        version: chatStageRuntimeConfigVersion,
      }),
    );

    renderChatStage();
    await screen.findByLabelText("Mini avatar mode");

    fireEvent.click(screen.getByRole("button", { name: "More input actions" }));
    const plusMenu = document.querySelector(".mini-avatar__plus-menu") as HTMLElement;
    expect(within(plusMenu).getByRole("button", { name: "Image" })).toBeInTheDocument();
    expect(within(plusMenu).getByRole("button", { name: "File" })).toBeInTheDocument();
    expect(within(plusMenu).queryByRole("button", { name: "Take photo" })).not.toBeInTheDocument();
    expect(within(plusMenu).queryByRole("button", { name: "Region screenshot" })).not.toBeInTheDocument();
  });

  it("reuses the active screen-share stream without re-prompting or stopping screen share", async () => {
    const shared = makeDisplayStream();
    const getDisplayMedia = vi.fn().mockResolvedValue(shared.stream);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getDisplayMedia },
    });
    mocks.uploadChatAttachments.mockResolvedValueOnce({
      attachments: [{ kind: "image", name: "shared-snip.png", path: "D:/staged/shared-snip.png" }],
    });

    const { unmount } = renderChatStage();
    await screen.findByRole("textbox");

    // The sample state has choices up, so the dialog toolbar is folded into its menu button.
    fireEvent.click(screen.getByRole("button", { name: "More controls" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Share screen" }));
    await waitFor(() => expect(getDisplayMedia).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "More controls" }));
    await screen.findByRole("menuitem", { name: "Stop screen sharing" });
    fireEvent.click(screen.getByRole("button", { name: "More controls" }));

    fireEvent.click(screen.getByRole("button", { name: "Region screenshot" }));
    await screen.findByRole("group", { name: "Rectangular screenshot selection area" });
    expect(getDisplayMedia).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
    fireEvent.click(screen.getByRole("button", { name: "Use screenshot" }));

    expect(await screen.findByRole("button", { name: "Remove attachment shared-snip.png" })).toBeInTheDocument();
    expect(shared.stop).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "More controls" }));
    expect(screen.getByRole("menuitem", { name: "Stop screen sharing" })).toBeInTheDocument();
    unmount();
  });
});
