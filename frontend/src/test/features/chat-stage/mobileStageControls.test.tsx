import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatStagePage } from "../../../features/chat-stage/ChatStagePage";
import { DialogStageControls } from "../../../features/chat-stage/components/DialogStageControls";
import type { ChatCommand, ChatSnapshot, PluginSlotContribution } from "../../../shared/platform/types";
import { I18nProvider } from "../../../shared/i18n";
import { ToastProvider } from "../../../shared/ui";

const repoMocks = vi.hoisted(() => ({
  getChatHistory: vi.fn(),
  getChatSnapshot: vi.fn(),
  getChatTheme: vi.fn(),
  listPluginPageSections: vi.fn(),
  listPluginSlotContributions: vi.fn<() => Promise<PluginSlotContribution[]>>(),
  runPluginSlotContribution: vi.fn(),
  sendChatCommand: vi.fn(),
  subscribeChatEvents: vi.fn(),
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

vi.mock("../../../entities/plugin/repository", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../entities/plugin/repository")>();
  return {
    ...actual,
    listPluginPageSections: (query: unknown) => repoMocks.listPluginPageSections(query),
    listPluginSlotContributions: () => repoMocks.listPluginSlotContributions(),
    runPluginSlotContribution: (...args: unknown[]) => repoMocks.runPluginSlotContribution(...args),
  };
});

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

function setWindowSize(width: number, height: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: height });
}

function makeAction(
  id: string,
  label: string,
  overrides: Partial<PluginSlotContribution> = {},
): PluginSlotContribution {
  return {
    actionLabel: label,
    actionType: "callback",
    actionable: true,
    description: label,
    icon: "sparkles",
    id,
    order: 10,
    pageId: "",
    pluginId: "demo.plugin",
    pluginVersion: "1.0.0",
    presentation: "button",
    slot: "chat-dialog-actions",
    title: label,
    variant: "ghost",
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<ChatSnapshot> = {}): ChatSnapshot {
  return {
    backgroundPath: "asset://school.png",
    characterName: "Mio",
    dialogText: "Hello mobile controls",
    historyEntries: [],
    historyPath: "data/chat_history/default.json",
    inputDraft: "",
    options: [],
    sprites: [{ avatarType: "static", modelUrl: "", id: "mio", label: "Mio", path: "asset://mio.png", slot: 0 }],
    status: "idle",
    voiceLanguage: "ja",
    ...overrides,
  };
}

function renderWithProviders(ui: JSX.Element) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <I18nProvider language="en">
          <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>{ui}</MemoryRouter>
        </I18nProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

function makeControlsProps(
  overrides: Partial<Parameters<typeof DialogStageControls>[0]> = {},
): Parameters<typeof DialogStageControls>[0] {
  return {
    asrEnabled: false,
    auto: false,
    bgmVolume: 0.5,
    closeLabel: "Close chat",
    configOpen: false,
    effectVolume: 0.5,
    hidden: false,
    hideCloseButton: false,
    locked: false,
    longPressTalk: false,
    mobile: true,
    onAutoChange: vi.fn(),
    onBgmVolumeChange: vi.fn(),
    onCancelBatch: vi.fn(),
    onCloseSurface: vi.fn(),
    onCommand: vi.fn(),
    onConfigOpenChange: vi.fn(),
    onEffectVolumeChange: vi.fn(),
    onFlushBatch: vi.fn(),
    onLockedChange: vi.fn(),
    onLongPressTalkChange: vi.fn(),
    onOpenHistory: vi.fn(),
    onOpenPluginPage: vi.fn(),
    onTurnOptionsChange: vi.fn(),
    sessionId: "sess-mobile",
    showAsrControl: false,
    turnOptions: { batchEnabled: false, batchIdleSeconds: 5, interruptEnabled: true },
    turnState: {
      enabled: false,
      pendingCount: 0,
      pendingMessages: [],
      remainingSeconds: null,
      scheduled: false,
      typing: false,
    },
    ...overrides,
  };
}

describe("mobile dialog stage controls menu overflow", () => {
  const originalWidth = window.innerWidth;
  const originalHeight = window.innerHeight;

  beforeEach(() => {
    vi.clearAllMocks();
    setWindowSize(1280, 820);
    window.localStorage.removeItem("shinsekai-chat-stage-runtime-config");
    repoMocks.listPluginSlotContributions.mockResolvedValue([]);
    repoMocks.listPluginPageSections.mockResolvedValue([]);
    repoMocks.runPluginSlotContribution.mockResolvedValue({
      id: "vote",
      kind: "success",
      message: "Done",
      pluginId: "demo.plugin",
    });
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

  it("limits mobile rail to 4 pinned controls plus Menu and moves Auto-play and Close into the Menu popover", () => {
    const onAutoChange = vi.fn();
    const onCloseSurface = vi.fn();
    const { container } = renderWithProviders(
      <DialogStageControls {...makeControlsProps({ auto: true, onAutoChange, onCloseSurface })} />,
    );

    const rail = container.querySelector(".dialog-stage-controls__rail") as HTMLElement;
    const inlineButtons = within(rail).getAllByRole("button");
    expect(inlineButtons).toHaveLength(5);
    expect(inlineButtons.map((btn) => btn.getAttribute("aria-label"))).toEqual([
      "Open history",
      "Retry reply",
      "Chat settings",
      "Chat appearance settings",
      "More controls",
    ]);
    expect(screen.queryByRole("button", { name: "Lock chat actions" })).not.toBeInTheDocument();
    expect(within(rail).queryByRole("button", { name: "Auto-play" })).not.toBeInTheDocument();
    expect(within(rail).queryByRole("button", { name: "Close chat" })).not.toBeInTheDocument();

    const menuButton = within(rail).getByRole("button", { name: "More controls" });
    expect(menuButton).toHaveAttribute("aria-expanded", "false");
    expect(menuButton).toHaveAttribute("aria-haspopup", "menu");
    expect(menuButton).toHaveAttribute("data-has-active-overflow", "true");

    fireEvent.click(menuButton);
    const menu = screen.getByRole("menu", { name: "More controls" });
    expect(rail.contains(menu)).toBe(false);
    expect(menu.parentElement).toBe(container.querySelector(".dialog-stage-controls__surface"));

    const autoItem = within(menu).getByRole("menuitem", { name: "Auto-play" });
    const closeItem = within(menu).getByRole("menuitem", { name: "Close chat" });
    expect(autoItem).toHaveAttribute("data-active", "true");
    expect(closeItem).toHaveAttribute("data-active", "false");

    fireEvent.click(autoItem);
    expect(onAutoChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    fireEvent.click(within(rail).getByRole("button", { name: "More controls" }));
    fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Close chat" }));
    expect(onCloseSurface).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("renders all 5 controls inline without a Menu button when total controls do not exceed 5", () => {
    const { container } = renderWithProviders(
      <DialogStageControls {...makeControlsProps({ hideCloseButton: true })} />,
    );

    const rail = container.querySelector(".dialog-stage-controls__rail") as HTMLElement;
    const inlineButtons = within(rail).getAllByRole("button");
    expect(inlineButtons).toHaveLength(5);
    expect(inlineButtons.map((btn) => btn.getAttribute("aria-label"))).toEqual([
      "Open history",
      "Retry reply",
      "Chat settings",
      "Chat appearance settings",
      "Auto-play",
    ]);
    expect(within(rail).queryByRole("button", { name: "More controls" })).not.toBeInTheDocument();
  });

  it("folds optional ASR, screen share, screen settings, and outfits into Menu and closes Menu on popover or Escape", () => {
    const onOpenScreenSettings = vi.fn();
    const { container } = renderWithProviders(
      <DialogStageControls
        {...makeControlsProps({
          asrEnabled: true,
          onOpenScreenSettings,
          onToggleScreenShare: vi.fn(),
          outfitCatalog: {
            Mio: { defaultGroup: "Casual", fallbackToDefaultGroup: true, groups: ["Casual", "Stage"] },
          },
          outfits: { Mio: { activeGroup: "Casual", characterName: "Mio", locked: false } },
          screenSharing: true,
          showAsrControl: true,
        })}
      />,
    );

    const rail = container.querySelector(".dialog-stage-controls__rail") as HTMLElement;
    expect(within(rail).getAllByRole("button")).toHaveLength(5);

    const menuButton = within(rail).getByRole("button", { name: "More controls" });
    fireEvent.click(menuButton);

    const menu = screen.getByRole("menu", { name: "More controls" });
    expect(within(menu).getByRole("menuitem", { name: "Auto-play" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Pause ASR" })).toHaveAttribute("data-active", "true");
    expect(within(menu).getByRole("menuitem", { name: "Stop screen sharing" })).toHaveAttribute("data-active", "true");
    expect(within(menu).getByRole("menuitem", { name: "Screen Perception" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Switch character outfits" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Close chat" })).toBeInTheDocument();

    fireEvent.click(within(menu).getByRole("menuitem", { name: "Switch character outfits" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Character Outfits" })).toBeInTheDocument();

    fireEvent.click(menuButton);
    expect(screen.queryByRole("dialog", { name: "Character Outfits" })).not.toBeInTheDocument();
    expect(screen.getByRole("menu", { name: "More controls" })).toBeInTheDocument();

    fireEvent.click(within(rail).getByRole("button", { name: "Chat settings" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Chat settings" })).toBeInTheDocument();

    fireEvent.click(menuButton);
    expect(screen.getByRole("menu", { name: "More controls" })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("folds chat-dialog-actions plugin items into the mobile Menu popover instead of a separate extension button", async () => {
    const onOpenPluginPage = vi.fn();
    repoMocks.listPluginSlotContributions.mockResolvedValue([
      makeAction("vote", "Vote", { order: 1 }),
      makeAction("board", "Game Board", {
        actionType: "open-plugin-page",
        order: 2,
        pageId: "board",
        pageMode: "overlay",
      }),
    ]);

    const { container } = renderWithProviders(
      <DialogStageControls {...makeControlsProps({ hideCloseButton: true, onOpenPluginPage })} />,
    );

    const rail = container.querySelector(".dialog-stage-controls__rail") as HTMLElement;
    const menuButton = await within(rail).findByRole("button", { name: "More controls" });
    expect(within(rail).getAllByRole("button")).toHaveLength(5);
    expect(within(rail).queryByRole("button", { name: "Plugin extensions" })).not.toBeInTheDocument();

    fireEvent.click(menuButton);
    const menu = screen.getByRole("menu", { name: "More controls" });
    expect(menu.querySelector(".dialog-stage-controls__overflow-divider")).not.toBeNull();
    expect(within(menu).getByRole("menuitem", { name: "Auto-play" })).toBeInTheDocument();
    const voteItem = within(menu).getByRole("menuitem", { name: "Vote" });
    expect(voteItem).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Game Board" })).toBeInTheDocument();

    fireEvent.click(voteItem);
    await waitFor(() =>
      expect(repoMocks.runPluginSlotContribution).toHaveBeenCalledWith(
        "demo.plugin",
        "vote",
        expect.objectContaining({ entityId: "sess-mobile", entityType: "chat-session", page: "chat-stage" }),
      ),
    );
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    fireEvent.click(within(rail).getByRole("button", { name: "More controls" }));
    fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Game Board" }));
    expect(onOpenPluginPage).toHaveBeenCalledWith({ mode: "overlay", pageId: "board", pluginId: "demo.plugin" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  const phoneRow = (container: HTMLElement) =>
    waitFor(() => {
      const found = container.querySelector<HTMLElement>(".input-layer__phone-bar .phone-stage-controls__row");
      expect(found).not.toBeNull();
      return found!;
    });

  it("opens the assistant's work window and permission level from the phone's drawer", async () => {
    setWindowSize(390, 844);
    const { container } = renderWithProviders(<ChatStagePage />);
    const choose = async (name: string) => {
      const row = await phoneRow(container);
      fireEvent.click(within(row).getByRole("button", { name: "More" }));
      const drawer = screen.getByRole("dialog", { name: "More controls" });
      fireEvent.click(within(drawer).getByRole("button", { name }));
      expect(screen.queryByRole("dialog", { name: "More controls" })).not.toBeInTheDocument();
    };

    await choose("Assistant");
    expect(await screen.findByRole("region", { name: "Assistant at work" })).toBeInTheDocument();
    await choose("Assistant");
    expect(screen.queryByRole("region", { name: "Assistant at work" })).not.toBeInTheDocument();

    await choose("Permission level");
    const page = screen.getByRole("dialog", { name: "Permission level" });
    const levels = await within(page).findAllByRole("radio");
    expect(levels).toHaveLength(3);
    fireEvent.click(levels[1]);
    await waitFor(() => expect(levels[1]).toBeChecked());
    fireEvent.click(within(page).getByRole("button", { name: "Back" }));
    expect(screen.queryByRole("dialog", { name: "Permission level" })).not.toBeInTheDocument();
  });

  it("shows a row of icons under the composer on a phone, one drawer for the rest, and restores full desktop controls when resized wide", async () => {
    setWindowSize(390, 844);
    const { container } = renderWithProviders(<ChatStagePage />);

    const stage = await waitFor(() => document.querySelector<HTMLElement>(".chat-stage")!);
    await waitFor(() => expect(stage.dataset.mobileStage).toBe("true"));

    // The toolbar renders itself into the composer, as the row under input and send: icons, named for screen readers.
    const row = await phoneRow(container);
    expect(
      within(row)
        .getAllByRole("button")
        .map((btn) => btn.getAttribute("aria-label")),
    ).toEqual(["Resume ASR", "Image", "Take photo", "History", "Auto-play", "More"]);
    expect(row.textContent).toBe("");
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
    // Neither of the old menus is left: no tools toggle on the top bar, no icon rail, no menu.
    expect(screen.queryByRole("button", { name: "Chat tools" })).not.toBeInTheDocument();
    expect(container.querySelector(".dialog-stage-controls__rail")).toBeNull();
    expect(container.querySelector(".top-stage-tools")).toBeNull();

    fireEvent.click(within(row).getByRole("button", { name: "More" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    const drawer = screen.getByRole("dialog", { name: "More controls" });
    for (const name of ["Retry reply", "Theme", "Usage", "File"]) {
      expect(within(drawer).getByRole("button", { name })).toBeInTheDocument();
    }
    // Ending the chat is the drawer's last button, after everything else.
    const drawerButtons = within(drawer).getAllByRole("button");
    expect(drawerButtons[drawerButtons.length - 1]).toBe(within(drawer).getByRole("button", { name: "End chat" }));

    // Chat settings on a phone leaves out the switch that is only about a keyboard key.
    fireEvent.click(drawer.querySelector<HTMLElement>('[data-tile-id="chat-settings"]')!);
    expect(screen.queryByRole("dialog", { name: "More controls" })).not.toBeInTheDocument();
    const settings = stage.querySelector<HTMLElement>(".mobile-stage-page")!;
    expect(settings.querySelector("#chat-turn-settings-batch")).not.toBeNull();
    expect(settings.querySelector("#chat-turn-settings-hold-to-talk")).toBeNull();
    fireEvent.click(within(settings).getByRole("button", { name: "Back" }));

    setWindowSize(1280, 820);
    act(() => {
      fireEvent(window, new Event("resize"));
    });

    await waitFor(() => expect(stage.dataset.mobileStage).toBe("false"));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    const rail = await waitFor(() => {
      expect(container.querySelector(".phone-stage-controls__row")).toBeNull();
      expect(container.querySelector(".phone-stage-top-bar")).toBeNull();
      const found = container.querySelector<HTMLElement>(".dialog-stage-controls__rail");
      expect(found).not.toBeNull();
      return found!;
    });
    expect(within(rail).queryByRole("button", { name: "More controls" })).not.toBeInTheDocument();
    expect(within(rail).getByRole("button", { name: "Lock chat actions" })).toBeInTheDocument();
    expect(within(rail).getByRole("button", { name: "Auto-play" })).toBeInTheDocument();
    expect(within(rail).getByRole("button", { name: "Close chat" })).toBeInTheDocument();
  });
});
