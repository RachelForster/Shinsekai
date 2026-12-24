import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatStagePage } from "../../../features/chat-stage/ChatStagePage";
import {
  isMobileStageViewport,
  MOBILE_STAGE_MAX_WIDTH,
  resolveChatStageSpriteSlotCount,
} from "../../../features/chat-stage/dialogViewportLayout";
import {
  CHAT_STAGE_MOBILE_SPRITE_SLOT_COUNT,
  CHAT_STAGE_SPRITE_SLOT_COUNT,
  limitChatStageSpritesToSlots,
} from "../../../features/chat-stage/state/sprites";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import type { RuntimeTarget } from "../../../shared/platform/runtimeTarget";
import type { ChatCommand, ChatSnapshot } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

const repoMocks = vi.hoisted(() => ({
  getChatHistory: vi.fn(),
  getChatSnapshot: vi.fn(),
  getChatTheme: vi.fn(),
  sendChatCommand: vi.fn(),
  subscribeChatEvents: vi.fn(),
}));

const runtimeTargetMocks = vi.hoisted(() => ({
  target: "web" as RuntimeTarget,
}));

vi.mock("../../../entities/chat/repository", () => ({
  closeChat: vi.fn().mockResolvedValue({}),
  getChatHistory: () => repoMocks.getChatHistory(),
  getChatHistoryVoice: vi.fn().mockResolvedValue([]),
  getChatReplay: () => new Promise(() => {}),
  getChatSnapshot: () => repoMocks.getChatSnapshot(),
  getChatTheme: () => repoMocks.getChatTheme(),
  sendChatCommand: (command: ChatCommand) => repoMocks.sendChatCommand(command),
  subscribeChatEvents: (listener: () => void) => repoMocks.subscribeChatEvents(listener),
  uploadChatAttachments: vi.fn().mockResolvedValue({ attachments: [] }),
}));

vi.mock("../../../entities/config/repository", () => ({
  getAppConfig: vi.fn().mockResolvedValue({ api_config: {} }),
}));

vi.mock("../../../entities/files/repository", () => ({
  browseFiles: vi.fn().mockResolvedValue({ cwd: "", entries: [], roots: [] }),
  fileUrl: (path: string) => path,
}));

vi.mock("../../../shared/plugin/PluginSlot", () => ({
  PluginSlot: () => null,
}));

vi.mock("../../../shared/desktop/chatWindow", () => ({
  closeChatSurface: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../../shared/desktop/desktopApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../shared/desktop/desktopApi")>();
  return {
    ...actual,
    isTauriDesktop: () => false,
  };
});

vi.mock("../../../shared/platform/runtimeTarget", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../shared/platform/runtimeTarget")>();
  return {
    ...actual,
    getRuntimeTarget: () => runtimeTargetMocks.target,
  };
});

function setWindowSize(width: number, height: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: height });
}

function makeSnapshot(overrides: Partial<ChatSnapshot> = {}): ChatSnapshot {
  return {
    backgroundPath: "asset://school.png",
    characterName: "Mio",
    dialogText: "Hello mobile stage",
    historyEntries: [],
    historyPath: "data/chat_history/default.json",
    inputDraft: "",
    options: [],
    sprites: [
      { avatarType: "static", modelUrl: "", id: "mio", label: "Mio", path: "asset://mio.png", slot: 0 },
      { avatarType: "static", modelUrl: "", id: "aoi", label: "Aoi", path: "asset://aoi.png", slot: 2 },
    ],
    status: "idle",
    voiceLanguage: "ja",
    ...overrides,
  };
}

function renderStage() {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={["/chat-stage"]}>
        <I18nProvider language="en">
          <ChatStagePage />
        </I18nProvider>
      </MemoryRouter>
    </ToastProvider>,
  );
}

describe("mobile stage single sprite slot", () => {
  const originalWidth = window.innerWidth;
  const originalHeight = window.innerHeight;

  beforeEach(() => {
    vi.clearAllMocks();
    runtimeTargetMocks.target = "web";
    setWindowSize(1280, 820);
    window.localStorage.removeItem("shinsekai-chat-stage-runtime-config");
    repoMocks.getChatSnapshot.mockResolvedValue(makeSnapshot());
    repoMocks.getChatHistory.mockResolvedValue([]);
    repoMocks.getChatTheme.mockResolvedValue({});
    repoMocks.sendChatCommand.mockResolvedValue({});
    repoMocks.subscribeChatEvents.mockReturnValue(vi.fn());
  });

  afterEach(() => {
    setWindowSize(originalWidth, originalHeight);
    window.localStorage.removeItem("shinsekai-chat-stage-runtime-config");
  });

  it("prefers the active speaker when limiting sprites to a single slot and falls back to latest", () => {
    const sprites = [
      { avatarType: "static", modelUrl: "", id: "mio", characterName: "Mio", label: "Mio", path: "mio.png", slot: 0 },
      { avatarType: "static", modelUrl: "", id: "ren", characterName: "Ren", label: "Ren", path: "ren.png", slot: 1 },
      { avatarType: "static", modelUrl: "", id: "aoi", characterName: "Aoi", label: "Aoi", path: "aoi.png", slot: 2 },
    ];

    expect(limitChatStageSpritesToSlots(sprites, CHAT_STAGE_MOBILE_SPRITE_SLOT_COUNT, "Mio")).toEqual([
      { avatarType: "static", modelUrl: "", id: "mio", characterName: "Mio", label: "Mio", path: "mio.png", slot: 0 },
    ]);
    expect(limitChatStageSpritesToSlots(sprites, CHAT_STAGE_MOBILE_SPRITE_SLOT_COUNT, "Narrator")).toEqual([
      { avatarType: "static", modelUrl: "", id: "aoi", characterName: "Aoi", label: "Aoi", path: "aoi.png", slot: 0 },
    ]);
    expect(limitChatStageSpritesToSlots(sprites, 2, "Mio")).toEqual([
      { avatarType: "static", modelUrl: "", id: "aoi", characterName: "Aoi", label: "Aoi", path: "aoi.png", slot: 0 },
      { avatarType: "static", modelUrl: "", id: "mio", characterName: "Mio", label: "Mio", path: "mio.png", slot: 1 },
    ]);
    expect(sprites.map((sprite) => sprite.slot)).toEqual([0, 1, 2]);
  });

  it("resolves mobile viewport detection and slot count across runtime targets", () => {
    expect(isMobileStageViewport(null)).toBe(false);
    expect(isMobileStageViewport({ expanded: false, height: 844, width: 0 })).toBe(false);
    expect(isMobileStageViewport({ expanded: false, height: 844, width: MOBILE_STAGE_MAX_WIDTH })).toBe(true);
    expect(isMobileStageViewport({ expanded: false, height: 844, width: MOBILE_STAGE_MAX_WIDTH + 1 })).toBe(false);

    expect(
      resolveChatStageSpriteSlotCount({
        remoteMobileAccess: false,
        runtimeTarget: "web",
        viewport: { expanded: false, height: 844, width: 390 },
      }),
    ).toBe(CHAT_STAGE_MOBILE_SPRITE_SLOT_COUNT);

    expect(
      resolveChatStageSpriteSlotCount({
        remoteMobileAccess: false,
        runtimeTarget: "mobile",
        viewport: { expanded: false, height: 390, width: 844 },
      }),
    ).toBe(CHAT_STAGE_MOBILE_SPRITE_SLOT_COUNT);

    expect(
      resolveChatStageSpriteSlotCount({
        remoteMobileAccess: true,
        runtimeTarget: "web",
        viewport: { expanded: false, height: 900, width: 1440 },
      }),
    ).toBe(CHAT_STAGE_MOBILE_SPRITE_SLOT_COUNT);

    expect(
      resolveChatStageSpriteSlotCount({
        remoteMobileAccess: false,
        runtimeTarget: "desktop",
        viewport: { expanded: false, height: 820, width: 1280 },
      }),
    ).toBe(CHAT_STAGE_SPRITE_SLOT_COUNT);

    expect(
      resolveChatStageSpriteSlotCount({
        remoteMobileAccess: false,
        runtimeTarget: "toy",
        viewport: null,
      }),
    ).toBe(CHAT_STAGE_SPRITE_SLOT_COUNT);
  });

  it("uses 1 centered sprite slot on narrow viewports and restores 3 slots on wide viewports", async () => {
    setWindowSize(390, 844);
    renderStage();

    const stage = await waitFor(() => document.querySelector<HTMLElement>(".chat-stage")!);
    await waitFor(() => expect(stage.dataset.spriteSlots).toBe("1"));
    expect(stage.dataset.mobileStage).toBe("true");

    const mobileFigures = document.querySelectorAll<HTMLElement>(".sprite-layer__figure");
    expect(mobileFigures).toHaveLength(1);
    expect(mobileFigures[0]?.dataset.slot).toBe("0");
    expect(mobileFigures[0]?.dataset.axisCenter).toBe("50");
    expect(mobileFigures[0]?.querySelector("img")).toHaveAttribute("alt", "Mio");

    setWindowSize(1280, 820);
    act(() => {
      fireEvent(window, new Event("resize"));
    });

    await waitFor(() => expect(stage.dataset.spriteSlots).toBe("3"));
    expect(stage.dataset.mobileStage).toBe("false");
    expect(document.querySelectorAll(".sprite-layer__figure")).toHaveLength(2);
  });

  it("keeps 1 sprite slot on mobile runtime targets even in wide landscape viewports", async () => {
    runtimeTargetMocks.target = "mobile";
    setWindowSize(844, 390);
    renderStage();

    const stage = await waitFor(() => document.querySelector<HTMLElement>(".chat-stage")!);
    await waitFor(() => expect(stage.dataset.spriteSlots).toBe("1"));
    expect(stage.dataset.mobileStage).toBe("true");
    expect(document.querySelectorAll(".sprite-layer__figure")).toHaveLength(1);
  });

  it("retains the thinking character in the single mobile slot during optimistic submission", async () => {
    setWindowSize(390, 844);
    repoMocks.getChatSnapshot.mockResolvedValue(
      makeSnapshot({
        turnOptions: { batchEnabled: false, batchIdleSeconds: 5, interruptEnabled: false },
      }),
    );
    repoMocks.sendChatCommand.mockImplementation(() => new Promise(() => {}));
    renderStage();

    const stage = await waitFor(() => document.querySelector<HTMLElement>(".chat-stage")!);
    await waitFor(() => expect(stage.dataset.spriteSlots).toBe("1"));

    const input = await screen.findByRole("textbox");
    fireEvent.change(input, { target: { value: "Hi Mio" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() =>
      expect(repoMocks.sendChatCommand).toHaveBeenCalledWith({
        payload: "Hi Mio",
        type: "send-message",
      }),
    );
    expect(await screen.findByText("Hi Mio")).toBeInTheDocument();
    expect(screen.getByText("You")).toBeInTheDocument();

    const mobileFigures = document.querySelectorAll<HTMLElement>(".sprite-layer__figure");
    expect(mobileFigures).toHaveLength(1);
    expect(mobileFigures[0]?.dataset.slot).toBe("0");
    expect(mobileFigures[0]?.dataset.axisCenter).toBe("50");
    expect(mobileFigures[0]?.querySelector("img")).toHaveAttribute("alt", "Mio");
    expect(document.querySelector('img[alt="Aoi"]')).toBeNull();
  });
});
