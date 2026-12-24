import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatStagePage } from "../../../features/chat-stage/ChatStagePage";
import type { StageLayerDefinition } from "../../../features/chat-stage/layers/types";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import type { ChatCommand, ChatSnapshot, ChatStageEvent } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

const mocks = {
  browseFiles: vi.fn(),
  closeChat: vi.fn(),
  getAppConfig: vi.fn(),
  getChatHistory: vi.fn(),
  getChatHistoryVoice: vi.fn(),
  getChatReplay: vi.fn(),
  getChatSnapshot: vi.fn(),
  getChatTheme: vi.fn(),
  sendChatCommand: vi.fn(),
  subscribeChatEvents: vi.fn(),
  uploadChatAttachments: vi.fn(),
};

vi.mock("../../../entities/chat/repository", () => ({
  closeChat: () => mocks.closeChat(),
  getChatHistory: () => mocks.getChatHistory(),
  getChatHistoryVoice: (voiceId: string) => mocks.getChatHistoryVoice(voiceId),
  getChatReplay: (id: string) => mocks.getChatReplay(id),
  getChatSnapshot: () => mocks.getChatSnapshot(),
  getChatTheme: () => mocks.getChatTheme(),
  sendChatCommand: (command: ChatCommand) => mocks.sendChatCommand(command),
  subscribeChatEvents: (listener: (event: ChatStageEvent) => void) => mocks.subscribeChatEvents(listener),
  uploadChatAttachments: (files: File[]) => mocks.uploadChatAttachments(files),
}));

vi.mock("../../../entities/config/repository", () => ({
  getAppConfig: () => mocks.getAppConfig(),
}));

vi.mock("../../../entities/files/repository", () => ({
  browseFiles: (options?: { path?: string; showHidden?: boolean }) => mocks.browseFiles(options),
  fileUrl: (path: string) => path,
}));

vi.mock("../../../features/chat-stage/theme/ChatThemeProvider", () => ({
  useOptionalChatTheme: () => null,
}));

vi.mock("../../../shared/plugin/PluginSlot", () => ({
  PluginSlot: () => null,
}));

vi.mock("../../../features/chat-stage/components/PluginPageOverlay", async () => {
  const { useEffect, useState } = await import("react");
  type Ev = { eventType: string; pluginId: string; seq: number };
  return {
    PluginPageOverlay: ({
      chrome,
      floating,
      inlineStage,
      interactive,
      layerId,
      layerSlot,
      onClose,
      subscribeBehaviorEvents,
      target,
    }: {
      chrome?: string;
      floating?: boolean;
      inlineStage?: boolean;
      interactive?: boolean;
      layerId?: string;
      layerSlot?: string;
      onClose: () => void;
      subscribeBehaviorEvents?: (listener: (event: Ev) => void, pluginId?: string) => () => void;
      target: { pageId: string; pluginId: string; presentationId?: string };
    }) => {
      const [events, setEvents] = useState<Ev[]>([]);
      useEffect(() => {
        if (!subscribeBehaviorEvents) {
          return;
        }
        return subscribeBehaviorEvents((event) => {
          setEvents((current) => [...current, event]);
        }, target.pluginId);
      }, [subscribeBehaviorEvents, target.pluginId]);

      return (
        <section
          aria-label={`Plugin layer ${target.pluginId}:${target.pageId}`}
          data-chrome={chrome}
          data-floating={floating ? "true" : "false"}
          data-inline-stage={inlineStage ? "true" : "false"}
          data-interactive={interactive ? "true" : "false"}
          data-layer-id={layerId}
          data-layer-slot={layerSlot}
        >
          <span>{`${target.pluginId}:${target.pageId}`}</span>
          <output data-testid={`events-${target.pageId}`}>
            {events.map((item) => `${item.seq}:${item.eventType}`).join(",")}
          </output>
          <button onClick={onClose} type="button">
            {`Close ${target.pageId}`}
          </button>
        </section>
      );
    },
  };
});

vi.mock("../../../shared/desktop/chatWindow", () => ({
  closeChatSurface: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../../shared/desktop/desktopApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../shared/desktop/desktopApi")>();
  return {
    ...actual,
    getDesktopWindowCursorPosition: vi.fn().mockResolvedValue({ x: 0, y: 0 }),
    isTauriDesktop: vi.fn().mockReturnValue(false),
  };
});

function baseSnapshot(): ChatSnapshot {
  return {
    backgroundPath: "asset://school.png",
    characterName: "Mio",
    dialogText: "Ready",
    historyEntries: [],
    historyPath: "D:/history/session.json",
    inputDraft: "",
    numericInfo: "idle / 2",
    options: [],
    sprites: [{ avatarType: "static", id: "mio", label: "Mio", modelUrl: "", path: "asset://mio.png" }],
    status: "idle",
    userDisplayName: "Aoi",
    voiceLanguage: "ja",
  };
}

function renderStage(extraLayers?: StageLayerDefinition[]) {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={["/chat-stage"]}>
        <I18nProvider language="en">
          <ChatStagePage extraLayers={extraLayers} />
        </I18nProvider>
      </MemoryRouter>
    </ToastProvider>,
  );
}

function findLayerById(container: HTMLElement, id: string): HTMLElement | undefined {
  return Array.from(container.querySelectorAll<HTMLElement>("[data-stage-layer-id]")).find(
    (el) => el.dataset.stageLayerId === id,
  );
}

describe("ChatStagePage slot layers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.removeItem("shinsekai-chat-stage-runtime-config");
    mocks.closeChat.mockResolvedValue(baseSnapshot());
    mocks.getAppConfig.mockResolvedValue({ api_config: {} });
    mocks.browseFiles.mockResolvedValue({ cwd: "", entries: [], roots: [] });
    mocks.getChatTheme.mockResolvedValue({});
    mocks.getChatSnapshot.mockResolvedValue(baseSnapshot());
    mocks.getChatHistory.mockResolvedValue([]);
    mocks.getChatHistoryVoice.mockResolvedValue([]);
    mocks.getChatReplay.mockReturnValue(new Promise(() => {}));
    mocks.sendChatCommand.mockResolvedValue(baseSnapshot());
    mocks.uploadChatAttachments.mockResolvedValue({ attachments: [] });
    mocks.subscribeChatEvents.mockReturnValue(vi.fn());
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("injects custom host extraLayers into specified stage slots", async () => {
    const extraLayers: StageLayerDefinition[] = [
      {
        id: "host:weather-backdrop",
        order: 35,
        pointerMode: "none",
        render: () => <div data-testid="host-weather">Rain Backdrop</div>,
        slot: "backdrop",
        source: "host",
      },
      {
        id: "host:compass-hud",
        order: 20,
        pointerMode: "auto",
        region: { anchor: "top-right", kind: "dock", width: "180px" },
        render: () => <div data-testid="host-compass">Compass HUD</div>,
        slot: "hud",
        source: "host",
      },
    ];

    const { container } = renderStage(extraLayers);
    await screen.findByText("Ready");

    const backdropWrapper = findLayerById(container, "host:weather-backdrop");
    const compassWrapper = findLayerById(container, "host:compass-hud");

    expect(backdropWrapper).toHaveAttribute("data-stage-slot", "backdrop");
    expect(backdropWrapper?.style.zIndex).toBe("135");
    expect(screen.getByTestId("host-weather")).toBeInTheDocument();

    expect(compassWrapper).toHaveAttribute("data-stage-slot", "hud");
    expect(compassWrapper?.style.zIndex).toBe("820");
    expect(compassWrapper).toHaveAttribute("data-region-anchor", "top-right");
    expect(compassWrapper).toHaveAttribute("data-chat-stage-hitbox", "true");
    expect(screen.getByTestId("host-compass")).toBeInTheDocument();
  });

  it("composes multiple concurrent plugin slot layers and manages them via StageLayerManagerPopover", async () => {
    let emit: ((event: ChatStageEvent) => void) | null = null;
    mocks.subscribeChatEvents.mockImplementation((listener) => {
      emit = listener;
      return vi.fn();
    });

    const { container } = renderStage();
    await screen.findByText("Ready");

    act(() => {
      emit?.({
        mode: "layer",
        order: 30,
        pageId: "bg-canvas",
        payload: { title: "Starfield" },
        pluginId: "plugin.alpha",
        pointerMode: "none",
        presentationId: "p-bg",
        replaces: ["background"],
        seq: 1,
        slot: "backdrop",
        ts: 1,
        type: "plugin.page.present",
        v: 1,
      });
      emit?.({
        chrome: "pill",
        mode: "layer",
        order: 40,
        pageId: "hud-timer",
        payload: { title: "Vote Timer" },
        pluginId: "plugin.alpha",
        presentationId: "p-hud",
        region: { anchor: "top-right", kind: "dock", width: "260px" },
        seq: 2,
        slot: "hud",
        ts: 2,
        type: "plugin.page.present",
        v: 1,
      });
      emit?.({
        mode: "overlay",
        pageId: "notes",
        payload: {},
        pluginId: "plugin.beta",
        presentationId: "p-float",
        seq: 3,
        ts: 3,
        type: "plugin.page.present",
        v: 1,
      });
    });

    const bgWrapper = await waitFor(() => {
      const found = findLayerById(container, "plugin:server:plugin.alpha\0p-bg");
      expect(found).toBeDefined();
      return found!;
    });
    const hudWrapper = findLayerById(container, "plugin:server:plugin.alpha\0p-hud");
    const floatWrapper = findLayerById(container, "plugin:server:plugin.beta\0p-float");
    const builtinBg = findLayerById(container, "builtin:background");

    expect(bgWrapper).toHaveAttribute("data-stage-slot", "backdrop");
    expect(bgWrapper).toHaveAttribute("data-pointer-mode", "none");
    expect(within(bgWrapper).getByLabelText("Plugin layer plugin.alpha:bg-canvas")).toHaveAttribute(
      "data-interactive",
      "false",
    );
    expect(bgWrapper.style.zIndex).toBe("130");
    expect(builtinBg).toHaveAttribute("hidden");
    expect(hudWrapper).toHaveAttribute("data-stage-slot", "hud");
    expect(hudWrapper).toHaveAttribute("data-pointer-mode", "auto");
    expect(hudWrapper?.style.zIndex).toBe("840");
    expect(hudWrapper?.style.width).toBe("260px");
    expect(floatWrapper).toHaveAttribute("data-stage-slot", "floating");
    expect(floatWrapper?.style.zIndex).toBe("1250");

    // Open StageLayerManagerPopover
    fireEvent.click(screen.getByRole("button", { name: "Manage stage layers" }));
    const popover = await screen.findByRole("dialog", { name: "Stage layers" });
    const items = Array.from(popover.querySelectorAll<HTMLElement>(".stage-layer-manager__item"));
    expect(items).toHaveLength(3);

    const bgItem = items.find((el) => el.textContent?.includes("Starfield"))!;
    const hudItem = items.find((el) => el.textContent?.includes("Vote Timer"))!;
    const floatItem = items.find((el) => el.textContent?.includes("plugin.beta:notes"))!;

    // Hide backdrop plugin layer -> restores built-in background; then Show again.
    fireEvent.click(within(bgItem).getByRole("button", { name: "Hide" }));
    expect(findLayerById(container, "builtin:background")).not.toHaveAttribute("hidden");
    expect(within(bgItem).getByRole("button", { name: "Show" })).toBeInTheDocument();

    fireEvent.click(within(bgItem).getByRole("button", { name: "Show" }));
    expect(findLayerById(container, "builtin:background")).toHaveAttribute("hidden");

    // Float HUD layer -> moves to floating slot; then Dock back to hud slot.
    fireEvent.click(within(hudItem).getByRole("button", { name: "Float" }));
    expect(findLayerById(container, "plugin:server:plugin.alpha\0p-hud")).toHaveAttribute(
      "data-stage-slot",
      "floating",
    );
    expect(within(hudItem).getByRole("button", { name: "Dock to stage" })).toBeInTheDocument();

    fireEvent.click(within(hudItem).getByRole("button", { name: "Dock to stage" }));
    expect(findLayerById(container, "plugin:server:plugin.alpha\0p-hud")).toHaveAttribute("data-stage-slot", "hud");

    // Close floating layer via manager -> sends dismiss-plugin-page command.
    fireEvent.click(within(floatItem).getByRole("button", { name: "Close" }));
    await waitFor(() =>
      expect(mocks.sendChatCommand).toHaveBeenCalledWith({
        payload: { pluginId: "plugin.beta", presentationId: "p-float" },
        type: "dismiss-plugin-page",
      }),
    );

    // Reset stage -> hides active server plugin layers and closes popover, restoring built-in background.
    fireEvent.click(within(popover).getByRole("button", { name: "Reset stage" }));
    expect(screen.queryByRole("dialog", { name: "Stage layers" })).not.toBeInTheDocument();
    expect(findLayerById(container, "builtin:background")).not.toHaveAttribute("hidden");
  });

  it("replays buffered behavior events to additional layers opened later by the same plugin", async () => {
    let emit: ((event: ChatStageEvent) => void) | null = null;
    mocks.subscribeChatEvents.mockImplementation((listener) => {
      emit = listener;
      return vi.fn();
    });

    renderStage();
    await screen.findByText("Ready");

    act(() => {
      emit?.({
        eventType: "phase.changed",
        payload: { phase: "night" },
        pluginId: "plugin.alpha",
        seq: 7,
        ts: 7,
        type: "plugin.behavior.event",
        v: 1,
      });
      emit?.({
        mode: "layer",
        pageId: "first-panel",
        payload: {},
        pluginId: "plugin.alpha",
        presentationId: "p-1",
        seq: 8,
        slot: "hud",
        ts: 8,
        type: "plugin.page.present",
        v: 1,
      });
    });

    expect(await screen.findByTestId("events-first-panel")).toHaveTextContent("7:phase.changed");

    act(() => {
      emit?.({
        mode: "layer",
        pageId: "second-panel",
        payload: {},
        pluginId: "plugin.alpha",
        presentationId: "p-2",
        seq: 9,
        slot: "midground",
        ts: 9,
        type: "plugin.page.present",
        v: 1,
      });
    });

    expect(await screen.findByTestId("events-second-panel")).toHaveTextContent("7:phase.changed");
    expect(screen.getByTestId("events-first-panel")).toHaveTextContent("7:phase.changed");
  });

  it("keeps legacy mode='overlay' layers visible during CG while hiding mode='layer' non-floating layers", async () => {
    let emit: ((event: ChatStageEvent) => void) | null = null;
    mocks.subscribeChatEvents.mockImplementation((listener) => {
      emit = listener;
      return vi.fn();
    });

    const { container } = renderStage();
    await screen.findByText("Ready");

    act(() => {
      emit?.({
        mode: "overlay",
        pageId: "notes",
        payload: {},
        pluginId: "plugin.legacy",
        presentationId: "p-legacy",
        seq: 1,
        ts: 1,
        type: "plugin.page.present",
        v: 1,
      });
      emit?.({
        mode: "layer",
        pageId: "modern-hud",
        payload: {},
        pluginId: "plugin.modern",
        presentationId: "p-modern",
        seq: 2,
        slot: "hud",
        ts: 2,
        type: "plugin.page.present",
        v: 1,
      });
      emit?.({
        seq: 3,
        ts: 3,
        type: "cg.show",
        url: "asset://cg.png",
        v: 1,
      });
    });

    await waitFor(() => {
      expect(findLayerById(container, "plugin:server:plugin.legacy\0p-legacy")).not.toHaveAttribute("hidden");
    });
    expect(findLayerById(container, "plugin:server:plugin.modern\0p-modern")).toHaveAttribute("hidden");
  });

  it("preserves pointerMode='none' for server layers restored from snapshot hydration", async () => {
    mocks.getChatSnapshot.mockResolvedValue({
      ...baseSnapshot(),
      pluginPagePresentations: [
        {
          mode: "layer",
          order: 25,
          pageId: "ambient-fx",
          payload: {},
          pluginId: "plugin.alpha",
          pointerMode: "none",
          presentationId: "p-hydrated",
          region: { kind: "full" },
          slot: "midground",
        },
      ],
    });

    const { container } = renderStage();
    await screen.findByText("Ready");

    const wrapper = await waitFor(() => {
      const found = findLayerById(container, "plugin:server:plugin.alpha\0p-hydrated");
      expect(found).toBeDefined();
      return found!;
    });
    expect(wrapper).toHaveAttribute("data-stage-slot", "midground");
    expect(wrapper).toHaveAttribute("data-pointer-mode", "none");
    expect(within(wrapper).getByLabelText("Plugin layer plugin.alpha:ambient-fx")).toHaveAttribute(
      "data-interactive",
      "false",
    );
  });
});
