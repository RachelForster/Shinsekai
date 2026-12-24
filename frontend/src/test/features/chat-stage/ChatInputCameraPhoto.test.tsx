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
import { sampleChatSnapshot, sampleConfig } from "../../../shared/platform/sampleData";
import type { ChatAttachmentInput, ChatSnapshot } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

const mocks = vi.hoisted(() => ({
  getAppConfig: vi.fn(),
  getChatHistory: vi.fn(),
  getChatHistoryVoice: vi.fn(),
  getChatReplay: vi.fn(),
  getChatSnapshot: vi.fn(),
  getChatTheme: vi.fn(),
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

vi.mock("../../../features/chat-stage/theme/ChatThemeProvider", () => ({
  useOptionalChatTheme: () => themeContextMocks.optional,
}));

vi.mock("../../../shared/plugin/PluginSlot", () => ({
  PluginSlot: () => null,
}));

function makeFakeStream(facingMode: "user" | "environment" = "user") {
  const stop = vi.fn();
  const track = {
    getSettings: () => ({ facingMode }),
    onended: null as null | (() => void),
    readyState: "live",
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

describe("ChatStage input camera photo capture", () => {
  let origMediaDevices: MediaDevices | undefined;
  let origCreateObjectUrl: typeof URL.createObjectURL | undefined;
  let origRevokeObjectUrl: typeof URL.revokeObjectURL | undefined;

  beforeEach(() => {
    origMediaDevices = navigator.mediaDevices;
    origCreateObjectUrl = URL.createObjectURL;
    origRevokeObjectUrl = URL.revokeObjectURL;

    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => "blob:camera-photo"),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => ({ drawImage: vi.fn() }) as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) =>
      cb(new Blob(["jpeg-bytes"], { type: "image/jpeg" })),
    );
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    Object.defineProperty(HTMLVideoElement.prototype, "readyState", { configurable: true, get: () => 4 });
    Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { configurable: true, get: () => 1280 });
    Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", { configurable: true, get: () => 720 });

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
    themeContextMocks.optional = null;
  });

  afterEach(() => {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: origMediaDevices });
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: origCreateObjectUrl });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: origRevokeObjectUrl });
    window.localStorage.removeItem("shinsekai-chat-stage-runtime-config");
    vi.restoreAllMocks();
  });

  it("takes a photo from pill layout + panel, uploads it as an image attachment, and submits it", async () => {
    const cam = makeFakeStream("user");
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue(cam.stream) },
    });
    themeContextMocks.optional = { style: { "--chat-input-layout": "pill" } as CSSProperties };
    mocks.uploadChatAttachments.mockResolvedValueOnce({
      attachments: [{ kind: "image", name: "photo-snap.jpg", path: "D:/staged/photo-snap.jpg" }],
    });

    renderChatStage();
    await screen.findByRole("textbox");

    fireEvent.click(screen.getByRole("button", { name: "More input actions" }));
    const panel = document.querySelector(".input-layer__panel") as HTMLElement;
    expect(within(panel).getByRole("button", { name: "Take photo" })).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole("button", { name: "Take photo" }));
    expect(await screen.findByRole("dialog", { name: "Take photo" })).toBeInTheDocument();

    await waitFor(() => expect(screen.getByRole("button", { name: "Capture" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Capture" }));
    await screen.findByAltText("Captured photo preview");
    fireEvent.click(screen.getByRole("button", { name: "Use photo" }));

    await waitFor(() => expect(mocks.uploadChatAttachments).toHaveBeenCalledTimes(1));
    const uploadedFiles = mocks.uploadChatAttachments.mock.calls[0]?.[0] as File[];
    expect(uploadedFiles).toHaveLength(1);
    expect(uploadedFiles[0]?.type).toBe("image/jpeg");
    expect(cam.stop).toHaveBeenCalledOnce();

    const attachmentChip = await screen.findByRole("button", { name: "Remove attachment photo-snap.jpg" });
    expect(attachmentChip).toHaveAttribute("data-kind", "image");

    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(mocks.sendChatCommand).toHaveBeenCalledWith({
        payload: {
          attachments: [{ kind: "image", name: "photo-snap.jpg", path: "D:/staged/photo-snap.jpg" }],
          text: "",
        },
        type: "send-message",
      }),
    );
  });

  it("exposes Take photo in default input layout and stages captured photo", async () => {
    const cam = makeFakeStream("user");
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue(cam.stream) },
    });
    mocks.uploadChatAttachments.mockResolvedValueOnce({
      attachments: [{ kind: "image", name: "default-photo.jpg", path: "D:/staged/default-photo.jpg" }],
    });

    renderChatStage();
    await screen.findByRole("textbox");

    const takePhotoButton = screen.getByRole("button", { name: "Take photo" });
    expect(document.querySelector(".input-layer__attachment-stack")).toHaveAttribute("data-has-camera", "true");
    fireEvent.click(takePhotoButton);

    await waitFor(() => expect(screen.getByRole("button", { name: "Capture" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Capture" }));
    await screen.findByAltText("Captured photo preview");
    fireEvent.click(screen.getByRole("button", { name: "Use photo" }));

    expect(await screen.findByRole("button", { name: "Remove attachment default-photo.jpg" })).toBeInTheDocument();
    expect(mocks.uploadChatAttachments).toHaveBeenCalledTimes(1);
  });

  it("blocks opening camera when attachment limit is already reached", async () => {
    const getUserMedia = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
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

    fireEvent.click(screen.getByRole("button", { name: "Take photo" }));

    expect(screen.queryByRole("dialog", { name: "Take photo" })).not.toBeInTheDocument();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(
      await screen.findByText(`You can attach up to ${CHAT_ATTACHMENT_LIMIT} items to one message.`),
    ).toBeInTheDocument();
  });

  it("does not add Take photo to the MiniAvatar + menu", async () => {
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
  });
});
