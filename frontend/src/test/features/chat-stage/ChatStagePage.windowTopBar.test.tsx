import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatStagePage } from "../../../features/chat-stage/ChatStagePage";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import type { ChatSnapshot, ChatStageEvent } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

const repoMocks = vi.hoisted(() => ({
  getChatHistory: vi.fn(),
  getChatSnapshot: vi.fn(),
  getChatTheme: vi.fn(),
  subscribeChatEvents: vi.fn(),
}));

const chatWindowMocks = vi.hoisted(() => ({
  closeChatSurface: vi.fn(),
}));

const desktopApiMocks = vi.hoisted(() => ({
  closeDesktopWindow: vi.fn(),
  getDesktopWindowCursorPosition: vi.fn(),
  isTauriDesktop: vi.fn(),
  minimizeDesktopWindow: vi.fn(),
  setDesktopChatWindowMiniInputShortcut: vi.fn(),
  setDesktopChatWindowMiniMode: vi.fn(),
  setDesktopWindowAlwaysOnTop: vi.fn(),
  setDesktopWindowClickThrough: vi.fn(),
  startDesktopWindowDrag: vi.fn(),
  startDesktopWindowResize: vi.fn(),
  syncDesktopChatWindowMiniLayout: vi.fn(),
  toggleMaximizeDesktopWindow: vi.fn(),
}));

vi.mock("../../../entities/chat/repository", () => ({
  closeChat: vi.fn().mockResolvedValue({}),
  getChatHistory: () => repoMocks.getChatHistory(),
  getChatHistoryVoice: vi.fn().mockResolvedValue([]),
  getChatReplay: () => new Promise(() => {}),
  getChatSnapshot: () => repoMocks.getChatSnapshot(),
  getChatTheme: () => repoMocks.getChatTheme(),
  sendChatCommand: vi.fn().mockResolvedValue({}),
  subscribeChatEvents: (listener: (event: ChatStageEvent) => void) => repoMocks.subscribeChatEvents(listener),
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
  closeChatSurface: (options: unknown) => chatWindowMocks.closeChatSurface(options),
}));

vi.mock("../../../shared/desktop/desktopApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../shared/desktop/desktopApi")>();
  return {
    ...actual,
    closeDesktopWindow: () => desktopApiMocks.closeDesktopWindow(),
    getDesktopWindowCursorPosition: () => desktopApiMocks.getDesktopWindowCursorPosition(),
    isTauriDesktop: () => desktopApiMocks.isTauriDesktop(),
    minimizeDesktopWindow: () => desktopApiMocks.minimizeDesktopWindow(),
    setDesktopChatWindowMiniInputShortcut: (shortcut: string | null) =>
      desktopApiMocks.setDesktopChatWindowMiniInputShortcut(shortcut),
    setDesktopChatWindowMiniMode: (enabled: boolean) => desktopApiMocks.setDesktopChatWindowMiniMode(enabled),
    setDesktopWindowAlwaysOnTop: (alwaysOnTop: boolean) => desktopApiMocks.setDesktopWindowAlwaysOnTop(alwaysOnTop),
    setDesktopWindowClickThrough: (ignore: boolean) => desktopApiMocks.setDesktopWindowClickThrough(ignore),
    startDesktopWindowDrag: () => desktopApiMocks.startDesktopWindowDrag(),
    startDesktopWindowResize: (direction: string) => desktopApiMocks.startDesktopWindowResize(direction),
    startDesktopWindowAspectResize: (direction: string) => desktopApiMocks.startDesktopWindowResize(direction),
    syncDesktopChatWindowMiniLayout: () => desktopApiMocks.syncDesktopChatWindowMiniLayout(),
    toggleMaximizeDesktopWindow: () => desktopApiMocks.toggleMaximizeDesktopWindow(),
  };
});

function makeSnapshot(overrides: Partial<ChatSnapshot> = {}): ChatSnapshot {
  return {
    backgroundPath: "asset://school.png",
    characterName: "Mio",
    dialogText: "Ready",
    historyEntries: [],
    historyPath: "D:/history/session.json",
    inputDraft: "",
    options: [],
    sprites: [{ avatarType: "static", modelUrl: "", id: "mio", label: "Mio", path: "asset://mio.png" }],
    status: "idle",
    voiceLanguage: "ja",
    ...overrides,
  };
}

function captureStageEvents() {
  let listener: ((event: ChatStageEvent) => void) | undefined;
  repoMocks.subscribeChatEvents.mockImplementation((next: (event: ChatStageEvent) => void) => {
    listener = next;
    return vi.fn();
  });
  return (event: ChatStageEvent) => act(() => listener?.(event));
}

function renderTopBarStage(props: ComponentProps<typeof ChatStagePage> = {}) {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={["/chat-stage"]}>
        <I18nProvider language="en">
          <ChatStagePage {...props} />
        </I18nProvider>
      </MemoryRouter>
    </ToastProvider>,
  );
}

describe("ChatStagePage chat-window-topbar slot", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.removeItem("shinsekai-chat-stage-runtime-config");
    repoMocks.getChatSnapshot.mockResolvedValue(makeSnapshot());
    repoMocks.getChatHistory.mockResolvedValue([]);
    repoMocks.getChatTheme.mockResolvedValue({});
    repoMocks.subscribeChatEvents.mockReturnValue(vi.fn());
    chatWindowMocks.closeChatSurface.mockResolvedValue(undefined);
    desktopApiMocks.closeDesktopWindow.mockResolvedValue(undefined);
    desktopApiMocks.getDesktopWindowCursorPosition.mockResolvedValue({ x: 0, y: 0 });
    desktopApiMocks.isTauriDesktop.mockReturnValue(true);
    desktopApiMocks.minimizeDesktopWindow.mockResolvedValue(undefined);
    desktopApiMocks.setDesktopChatWindowMiniInputShortcut.mockResolvedValue({ error: null, registered: false });
    desktopApiMocks.setDesktopChatWindowMiniMode.mockResolvedValue({ dockSide: "right" });
    desktopApiMocks.setDesktopWindowAlwaysOnTop.mockResolvedValue(undefined);
    desktopApiMocks.setDesktopWindowClickThrough.mockResolvedValue(undefined);
    desktopApiMocks.startDesktopWindowDrag.mockResolvedValue(undefined);
    desktopApiMocks.startDesktopWindowResize.mockResolvedValue(undefined);
    desktopApiMocks.syncDesktopChatWindowMiniLayout.mockResolvedValue({ dockSide: "right" });
    desktopApiMocks.toggleMaximizeDesktopWindow.mockResolvedValue(undefined);
  });

  afterEach(() => {
    window.localStorage.removeItem("shinsekai-chat-stage-runtime-config");
  });

  it("shows the topbar slot by default when a background is active while keeping TopStageTools intact", async () => {
    const { container } = renderTopBarStage();
    await screen.findByText("Ready");

    const windowRoot = container.querySelector(".chat-stage-window") as HTMLElement;
    expect(windowRoot).toHaveAttribute("data-standalone-desktop", "true");
    expect(windowRoot).toHaveAttribute("data-window-topbar-visible", "true");
    expect(windowRoot).toHaveAttribute("data-window-topbar-source", "background-default");

    const topBarSlot = container.querySelector('[data-window-slot="chat-window-topbar"]') as HTMLElement;
    expect(topBarSlot).toBeInTheDocument();
    expect(within(topBarSlot).getByRole("button", { name: "Minimize" })).toBeInTheDocument();
    expect(within(topBarSlot).getByRole("button", { name: "Maximize" })).toBeInTheDocument();
    expect(within(topBarSlot).getByRole("button", { name: "Close" })).toBeInTheDocument();

    const topControls = container.querySelector(".top-stage-tools__controls") as HTMLElement;
    expect(within(topControls).getByRole("button", { name: "Minimize" })).toBeInTheDocument();
    expect(within(topControls).getByRole("button", { name: "Maximize" })).toBeInTheDocument();
    expect(within(topControls).getByRole("button", { name: "Close" })).toBeInTheDocument();

    fireEvent.click(within(topBarSlot).getByRole("button", { name: "Minimize" }));
    fireEvent.click(within(topBarSlot).getByRole("button", { name: "Maximize" }));
    fireEvent.click(within(topBarSlot).getByRole("button", { name: "Close" }));
    fireEvent.mouseDown(topBarSlot, { button: 0 });
    fireEvent.doubleClick(topBarSlot);

    await waitFor(() => expect(desktopApiMocks.minimizeDesktopWindow).toHaveBeenCalledTimes(1));
    expect(desktopApiMocks.toggleMaximizeDesktopWindow).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(chatWindowMocks.closeChatSurface).toHaveBeenCalledTimes(1));
    expect(desktopApiMocks.closeDesktopWindow).not.toHaveBeenCalled();
    expect(desktopApiMocks.startDesktopWindowDrag).toHaveBeenCalledTimes(1);
  });

  it("hides the topbar slot on transparent backgrounds and toggles when background.change fires", async () => {
    repoMocks.getChatSnapshot.mockResolvedValue(makeSnapshot({ backgroundPath: "" }));
    const emit = captureStageEvents();

    const { container } = renderTopBarStage();
    await screen.findByText("Ready");

    const windowRoot = container.querySelector(".chat-stage-window") as HTMLElement;
    expect(windowRoot).toHaveAttribute("data-window-topbar-visible", "false");
    expect(windowRoot).toHaveAttribute("data-window-topbar-source", "background-default");
    expect(container.querySelector('[data-window-slot="chat-window-topbar"]')).not.toBeInTheDocument();

    const topControls = container.querySelector(".top-stage-tools__controls") as HTMLElement;
    fireEvent.click(within(topControls).getByRole("button", { name: "Minimize" }));
    fireEvent.click(within(topControls).getByRole("button", { name: "Maximize" }));
    fireEvent.click(within(topControls).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(desktopApiMocks.minimizeDesktopWindow).toHaveBeenCalledTimes(1));
    expect(desktopApiMocks.toggleMaximizeDesktopWindow).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(chatWindowMocks.closeChatSurface).toHaveBeenCalledTimes(1));

    emit({ seq: 2, ts: 2, type: "background.change", url: "asset://classroom.png", v: 1 });
    await waitFor(() => expect(container.querySelector('[data-window-slot="chat-window-topbar"]')).toBeInTheDocument());

    emit({ seq: 3, ts: 3, type: "background.change", url: "", v: 1 });
    await waitFor(() =>
      expect(container.querySelector('[data-window-slot="chat-window-topbar"]')).not.toBeInTheDocument(),
    );
  });

  it("applies SessionBehavior stagePolicy.windowTopbar, preserves click-through hitbox, and hides in mini-avatar mode", async () => {
    repoMocks.getChatSnapshot.mockResolvedValue(makeSnapshot({ backgroundPath: "" }));
    const emit = captureStageEvents();

    const { container } = renderTopBarStage();
    await screen.findByText("Ready");

    const windowRoot = container.querySelector(".chat-stage-window") as HTMLElement;
    expect(windowRoot).toHaveAttribute("data-window-topbar-visible", "false");

    emit({
      behavior: {
        behaviorId: "demo.behavior",
        pluginId: "demo.plugin",
        stagePolicy: {
          allowFreeTextInterject: true,
          allowUnboundSpeakers: true,
          hideInputLayer: false,
          playbackEndAction: "idle",
          windowTopbar: "show",
        },
        stateVersion: 1,
      },
      seq: 2,
      ts: 2,
      type: "behavior.state.replace",
      v: 1,
    });
    await waitFor(() => expect(windowRoot).toHaveAttribute("data-window-topbar-visible", "true"));
    expect(windowRoot).toHaveAttribute("data-window-topbar-source", "behavior");

    const topBar = container.querySelector('[data-window-slot="chat-window-topbar"]') as HTMLElement;
    expect(topBar).toHaveAttribute("data-chat-stage-hitbox", "true");
    desktopApiMocks.setDesktopWindowClickThrough.mockClear();
    fireEvent.pointerMove(topBar);
    expect(desktopApiMocks.setDesktopWindowClickThrough).toHaveBeenCalledWith(false);

    emit({ seq: 3, ts: 3, type: "background.change", url: "asset://school.png", v: 1 });
    emit({
      behavior: {
        behaviorId: "demo.behavior",
        pluginId: "demo.plugin",
        stagePolicy: {
          allowFreeTextInterject: true,
          allowUnboundSpeakers: true,
          hideInputLayer: false,
          playbackEndAction: "idle",
          windowTopbar: "hide",
        },
        stateVersion: 2,
      },
      seq: 4,
      ts: 4,
      type: "behavior.state.replace",
      v: 1,
    });
    await waitFor(() => expect(windowRoot).toHaveAttribute("data-window-topbar-visible", "false"));
    expect(windowRoot).toHaveAttribute("data-window-topbar-source", "behavior");

    emit({
      behavior: {
        behaviorId: "demo.behavior",
        pluginId: "demo.plugin",
        stagePolicy: {
          allowFreeTextInterject: true,
          allowUnboundSpeakers: true,
          hideInputLayer: false,
          playbackEndAction: "idle",
          windowTopbar: "auto",
        },
        stateVersion: 3,
      },
      seq: 5,
      ts: 5,
      type: "behavior.state.replace",
      v: 1,
    });
    await waitFor(() => expect(windowRoot).toHaveAttribute("data-window-topbar-visible", "true"));
    expect(windowRoot).toHaveAttribute("data-window-topbar-source", "background-default");

    const miniButton = container.querySelector<HTMLButtonElement>(".top-stage-tools__button--mini-avatar");
    expect(miniButton).not.toBeNull();
    fireEvent.click(miniButton!);
    await waitFor(() => expect(windowRoot).toHaveAttribute("data-window-topbar-visible", "false"));
    expect(windowRoot).toHaveAttribute("data-window-topbar-source", "unavailable");
  });

  it("wraps custom renderWindowTopBarSlot output inside one topbar hitbox container", async () => {
    repoMocks.getChatSnapshot.mockResolvedValue(makeSnapshot({ backgroundPath: "" }));

    const shown = renderTopBarStage({
      renderWindowTopBarSlot: ({ slotId, source }) => (
        <header data-testid="custom-window-topbar">{`${slotId}:${source}`}</header>
      ),
      windowTopBar: "show",
    });

    await screen.findByText("Ready");
    const wrapper = shown.container.querySelector(".chat-stage-window__topbar") as HTMLElement;
    expect(wrapper).toBeInTheDocument();
    expect(wrapper).toHaveAttribute("data-window-slot", "chat-window-topbar");
    expect(wrapper).toHaveAttribute("data-window-slot-source", "host");
    expect(wrapper).toHaveAttribute("data-chat-stage-hitbox", "true");
    const customBar = shown.getByTestId("custom-window-topbar");
    expect(wrapper).toContainElement(customBar);
    expect(customBar).toHaveTextContent("chat-window-topbar:host");

    desktopApiMocks.setDesktopWindowClickThrough.mockClear();
    fireEvent.pointerMove(customBar);
    expect(desktopApiMocks.setDesktopWindowClickThrough).toHaveBeenCalledWith(false);
    shown.unmount();

    const nullSlot = renderTopBarStage({
      renderWindowTopBarSlot: () => null,
      windowTopBar: "show",
    });
    await screen.findByText("Ready");
    const nullRoot = nullSlot.container.querySelector(".chat-stage-window") as HTMLElement;
    const nullChildren = Array.from(nullRoot.children).filter(
      (element) => !element.classList.contains("desktop-resize-handles"),
    );
    expect(nullChildren).toHaveLength(2);
    expect(nullChildren[0]).toHaveClass("chat-stage-window__topbar");
    expect(nullChildren[0]).toHaveAttribute("data-chat-stage-hitbox", "true");
    expect(nullChildren[1]).toHaveClass("chat-stage");
    nullSlot.unmount();

    const fragmentSlot = renderTopBarStage({
      renderWindowTopBarSlot: () => (
        <>
          <span>Left</span>
          <span>Right</span>
        </>
      ),
      windowTopBar: "show",
    });
    await screen.findByText("Ready");
    const fragmentRoot = fragmentSlot.container.querySelector(".chat-stage-window") as HTMLElement;
    const fragmentChildren = Array.from(fragmentRoot.children).filter(
      (element) => !element.classList.contains("desktop-resize-handles"),
    );
    expect(fragmentChildren).toHaveLength(2);
    expect(fragmentChildren[0]).toHaveClass("chat-stage-window__topbar");
    expect(fragmentChildren[0]).toHaveTextContent("LeftRight");
    expect(fragmentChildren[1]).toHaveClass("chat-stage");
    fragmentSlot.unmount();

    repoMocks.getChatSnapshot.mockResolvedValue(makeSnapshot({ backgroundPath: "asset://school.png" }));
    const hidden = renderTopBarStage({
      renderWindowTopBarSlot: () => <header data-testid="custom-window-topbar">Should not render</header>,
      windowTopBar: "hide",
    });
    await screen.findByText("Ready");
    expect(hidden.queryByTestId("custom-window-topbar")).not.toBeInTheDocument();
    expect(hidden.container.querySelector('[data-window-slot="chat-window-topbar"]')).not.toBeInTheDocument();
    expect(hidden.container.querySelector(".chat-stage-window")).toHaveAttribute("data-window-topbar-visible", "false");
    expect(hidden.container.querySelector(".chat-stage-window")).toHaveAttribute("data-window-topbar-source", "host");
  });
});
