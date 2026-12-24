import { act, fireEvent, render, renderHook, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DialogStageControls } from "../../../features/chat-stage/components/DialogStageControls";
import { useDialogControlsDensity } from "../../../features/chat-stage/hooks/useDialogControlsDensity";
import { I18nProvider } from "../../../shared/i18n";

/** A stage holding the toolbar, whose rail reports the given width at each density. */
function mountToolbar(widths: Record<"full" | "tight" | "compact", number>) {
  const stage = document.createElement("div");
  stage.className = "chat-stage";
  const root = document.createElement("div");
  const surface = document.createElement("div");
  const rail = document.createElement("div");
  rail.append(document.createElement("button"));
  surface.append(rail);
  root.append(surface);
  stage.append(root);
  document.body.append(stage);

  let stageWidth = 1280;
  Object.defineProperty(stage, "clientWidth", { configurable: true, get: () => stageWidth });
  Object.defineProperty(rail, "scrollWidth", {
    configurable: true,
    get: () => widths[(root.dataset.density as keyof typeof widths) || "full"],
  });
  return {
    refs: { railRef: { current: rail }, rootRef: { current: root }, surfaceRef: { current: surface } },
    resize(width: number) {
      stageWidth = width;
      act(() => {
        window.dispatchEvent(new Event("resize"));
      });
    },
    root,
  };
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
    mobile: false,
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
    onToggleScreenShare: vi.fn(),
    onToggleVideoCall: vi.fn(),
    onTurnOptionsChange: vi.fn(),
    outfitCatalog: {
      Mio: { defaultGroup: "Casual", fallbackToDefaultGroup: true, groups: ["Casual", "Stage"] },
    },
    outfits: { Mio: { activeGroup: "Casual", characterName: "Mio", locked: false } },
    sessionId: "sess-desktop",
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

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    bottom: top + height,
    height,
    left,
    right: left + width,
    toJSON: () => ({}),
    top,
    width,
    x: left,
    y: top,
  };
}

describe("dialog controls density", () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it("uses the label-less row where it fits, and folds only when even that row does not", () => {
    const toolbar = mountToolbar({ compact: 400, full: 740, tight: 600 });
    const { result } = renderHook(() => useDialogControlsDensity({ hidden: false, ...toolbar.refs }));
    expect(toolbar.root.dataset.density).toBe("full");

    // 560 - 2 * 12 safe inset = 536 of room: tight (600) does not fit, compact (400) does.
    toolbar.resize(560);
    expect(toolbar.root.dataset.density).toBe("compact");
    expect(result.current.overflowing).toBe(false);

    toolbar.resize(360);
    expect(result.current.overflowing).toBe(true);

    toolbar.resize(1280);
    expect(toolbar.root.dataset.density).toBe("full");
    expect(result.current.overflowing).toBe(false);
  });

  it("expands all desktop controls on wide screens and progressively folds lowest-priority controls when colliding with the nameplate", () => {
    let stageWidth = 1920;
    let dialogLeft = 400;
    let dialogWidth = 1120;
    let nameWidth = 140;

    // Mock button natural widths per density so DialogStageControls measures real per-control sizes.
    const originalOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      get() {
        const el = this as HTMLElement;
        if (el.classList.contains("chat-stage")) return stageWidth;
        if (el.classList.contains("dialog-stage-controls")) return dialogWidth;
        if (el.matches("[data-control-id], [data-measure-menu='true']")) {
          const root = el.closest<HTMLElement>(".dialog-stage-controls");
          const density = root?.dataset.density || "full";
          if (density === "compact") return 28;
          if (density === "tight") return el.dataset.measureMenu ? 54 : 58;
          return el.dataset.measureMenu ? 64 : 70;
        }
        return 0;
      },
    });

    try {
      const { container } = render(
        <I18nProvider language="en">
          <div className="chat-stage" data-desktop-dock="true">
            <div className="dialog-stack">
              <div className="dialog-layer">
                <p className="dialog-layer__name">Hoshina</p>
              </div>
            </div>
            <div className="dialog-toolbar-layer" data-placement="dialog-top" style={{ justifyContent: "flex-end" }}>
              <DialogStageControls {...makeControlsProps()} />
            </div>
          </div>
        </I18nProvider>,
      );

      const stage = container.querySelector<HTMLElement>(".chat-stage")!;
      const dialog = container.querySelector<HTMLElement>(".dialog-layer")!;
      const nameTag = container.querySelector<HTMLElement>(".dialog-layer__name")!;
      const controls = container.querySelector<HTMLElement>(".dialog-stage-controls")!;
      const surface = container.querySelector<HTMLElement>(".dialog-stage-controls__surface")!;
      const rail = container.querySelector<HTMLElement>(".dialog-stage-controls__rail")!;

      Object.defineProperty(stage, "clientWidth", { configurable: true, get: () => stageWidth });
      vi.spyOn(stage, "getBoundingClientRect").mockImplementation(() => makeRect(0, 0, stageWidth, 900));
      vi.spyOn(dialog, "getBoundingClientRect").mockImplementation(() => makeRect(dialogLeft, 680, dialogWidth, 140));
      vi.spyOn(nameTag, "getBoundingClientRect").mockImplementation(() =>
        makeRect(dialogLeft + 20, 650, nameWidth, 30),
      );
      vi.spyOn(controls, "getBoundingClientRect").mockImplementation(() => makeRect(dialogLeft, 650, dialogWidth, 30));
      vi.spyOn(surface, "getBoundingClientRect").mockImplementation(() => makeRect(dialogLeft + 300, 650, 500, 30));

      const triggerResize = () => {
        act(() => {
          window.dispatchEvent(new Event("resize"));
        });
      };

      // Wide screen: 1120 - (20 + 140) - 8 = 952px room => all 10 controls fit in "full" with zero folding!
      triggerResize();
      expect(controls).toHaveAttribute("data-density", "full");
      expect(controls).toHaveAttribute("data-collapsed", "false");
      expect(controls).toHaveAttribute("data-folded", "none");
      expect(within(rail).queryByRole("button", { name: "More controls" })).not.toBeInTheDocument();
      expect(within(rail).getAllByRole("button")).toHaveLength(10);

      // Nameplate widens (e.g. long character title) leaving ~530px to the right of the nameplate:
      // 10 controls in tight (580px) would squeeze the nameplate, so ONLY the 2 lowest-priority controls
      // ("Video call" and "Close chat") fold into "More controls", while the other 8 stay visible with labels!
      nameWidth = 562;
      triggerResize();
      expect(controls).toHaveAttribute("data-density", "tight");
      expect(controls).toHaveAttribute("data-collapsed", "true");
      expect(controls).toHaveAttribute("data-folded", "rest");
      expect(within(rail).getByRole("button", { name: "Lock chat actions" })).toBeInTheDocument();
      expect(within(rail).getByRole("button", { name: "Open history" })).toBeInTheDocument();
      expect(within(rail).getByRole("button", { name: "Chat settings" })).toBeInTheDocument();
      expect(within(rail).getByRole("button", { name: "Share screen" })).toBeInTheDocument();
      expect(within(rail).queryByRole("button", { name: "Video call" })).not.toBeInTheDocument();
      expect(within(rail).queryByRole("button", { name: "Close chat" })).not.toBeInTheDocument();

      const moreBtn = within(rail).getByRole("button", { name: "More controls" });
      fireEvent.click(moreBtn);
      const menu = within(controls).getByRole("menu", { name: "More controls" });
      expect(within(menu).getByRole("menuitem", { name: "Video call" })).toBeInTheDocument();
      expect(within(menu).getByRole("menuitem", { name: "Close chat" })).toBeInTheDocument();
      expect(within(menu).queryByRole("menuitem", { name: "Open history" })).not.toBeInTheDocument();

      // Very narrow space (~160px left next to nameplate): switches to compact icon-only and keeps top 4 icons + More!
      nameWidth = 932;
      triggerResize();
      expect(controls).toHaveAttribute("data-density", "compact");
      expect(controls).toHaveAttribute("data-folded", "rest");
      const compactIds = within(rail)
        .getAllByRole("button")
        .map((btn) => btn.getAttribute("data-control-id") ?? "menu");
      expect(compactIds).toEqual(["lock", "history", "auto", "outfit", "menu"]);

      // Nameplate shortens again => immediately unfolds back to full with all 10 controls!
      nameWidth = 140;
      triggerResize();
      expect(controls).toHaveAttribute("data-density", "full");
      expect(controls).toHaveAttribute("data-collapsed", "false");
      expect(controls).toHaveAttribute("data-folded", "none");
      expect(within(rail).getAllByRole("button")).toHaveLength(10);
    } finally {
      if (originalOffsetWidth) {
        Object.defineProperty(HTMLElement.prototype, "offsetWidth", originalOffsetWidth);
      } else {
        delete (HTMLElement.prototype as { offsetWidth?: unknown }).offsetWidth;
      }
    }
  });
});
