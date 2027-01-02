// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatStageModal } from "../../../features/chat-stage/components/ChatStageModal";
import { clampFloatingOffset } from "../../../features/chat-stage/hooks/useFloatingPanelDrag";

const viewport = { height: 600, width: 800 };

class TestPointerEvent extends MouseEvent {
  pointerId: number;
  pointerType: string;

  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
    this.pointerType = init.pointerType ?? "mouse";
  }
}

beforeEach(() => {
  vi.stubGlobal("PointerEvent", TestPointerEvent);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("clampFloatingOffset", () => {
  it("keeps the panel inside the viewport on every edge", () => {
    const rect = { bottom: 300, left: 100, right: 500, top: 100 };
    const applied = { x: 0, y: 0 };

    expect(clampFloatingOffset({ x: -500, y: -500 }, rect, applied, viewport)).toEqual({ x: -100, y: -100 });
    expect(clampFloatingOffset({ x: 900, y: 900 }, rect, applied, viewport)).toEqual({ x: 300, y: 300 });
    expect(clampFloatingOffset({ x: 40, y: -20 }, rect, applied, viewport)).toEqual({ x: 40, y: -20 });
  });

  it("accounts for the offset already applied to the measured rect", () => {
    const rect = { bottom: 350, left: 150, right: 550, top: 150 };

    expect(clampFloatingOffset({ x: 900, y: 0 }, rect, { x: 50, y: 50 }, viewport)).toEqual({ x: 300, y: 0 });
  });

  it("pins the leading edge when the panel is larger than the viewport", () => {
    const rect = { bottom: 700, left: 0, right: 900, top: 10 };

    expect(clampFloatingOffset({ x: 120, y: 80 }, rect, { x: 0, y: 0 }, viewport)).toEqual({ x: 0, y: -10 });
  });
});

function renderStage(floating: boolean, onClose = vi.fn()) {
  render(
    <div className="chat-stage">
      <button type="button">stage dialog</button>
      <div className="chat-stage__slot-layer">
        <ChatStageModal
          backdropClassName="test-backdrop"
          closeLabel="close"
          dialogClassName="test-dialog"
          floating={floating}
          labelledBy="test-title"
          onClose={onClose}
          open
          title="Panel"
        >
          <div className="chat-stage-modal__body">body</div>
        </ChatStageModal>
      </div>
    </div>,
  );
  return onClose;
}

describe("ChatStageModal floating mode", () => {
  it("stays non-modal and leaves the main dialog interactive", () => {
    const onClose = renderStage(true);
    const dialog = screen.getByRole("dialog");
    const backdrop = dialog.parentElement as HTMLElement;

    expect(dialog).toHaveAttribute("aria-modal", "false");
    expect(dialog).toHaveClass("chat-stage-modal--floating");
    expect(dialog).toHaveAttribute("data-chat-stage-hitbox", "true");
    expect(backdrop).toHaveClass("chat-stage-modal-backdrop--floating");
    expect(backdrop).not.toHaveAttribute("data-chat-stage-hitbox");
    const stageButton = screen.getByText("stage dialog");
    expect(stageButton.inert).not.toBe(true);
    expect(stageButton).not.toHaveAttribute("aria-hidden");

    fireEvent.mouseDown(backdrop);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("drags from the header with the mouse and ignores header buttons and touch", () => {
    renderStage(true);
    const dialog = screen.getByRole("dialog");
    const header = dialog.querySelector(".chat-stage-modal__header") as HTMLElement;
    vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ height: 200, width: 300, x: 100, y: 100 }),
    );
    Object.assign(window, { innerHeight: 600, innerWidth: 800 });

    fireEvent.pointerDown(screen.getByRole("button", { name: "close" }), { clientX: 10, clientY: 10, pointerId: 2 });
    fireEvent.pointerMove(header, { clientX: 200, clientY: 200, pointerId: 2 });
    expect(dialog.style.transform).toBe("translate3d(0px, 0px, 0)");

    fireEvent.pointerDown(header, { button: 0, clientX: 150, clientY: 110, pointerId: 3, pointerType: "touch" });
    expect(dialog).not.toHaveAttribute("data-dragging");

    fireEvent.pointerDown(header, { button: 0, clientX: 150, clientY: 110, pointerId: 1, pointerType: "mouse" });
    expect(dialog).toHaveAttribute("data-dragging", "true");
    fireEvent.pointerMove(header, { clientX: 210, clientY: 2000, pointerId: 1, pointerType: "mouse" });
    expect(dialog.style.transform).toBe("translate3d(60px, 300px, 0)");
    fireEvent.pointerUp(header, { pointerId: 1, pointerType: "mouse" });
    expect(dialog).not.toHaveAttribute("data-dragging");
    expect(dialog).toHaveAttribute("data-floating-front", "true");
  });

  it("keeps blocking modal behaviour when not floating", () => {
    renderStage(false);
    const dialog = screen.getByRole("dialog");

    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog.style.transform).toBe("");
    expect(screen.getByText("stage dialog").closest("[aria-hidden='true']")).not.toBeNull();
  });
});

describe("floating panel stacking", () => {
  it("drops floating panels below every drawer slot while a blocking overlay is open", () => {
    const css = readFileSync("src/features/chat-stage/styles/modal-shell.css", "utf8");
    const rule =
      /\.chat-stage\[data-blocking-overlay="true"\]\s+\.chat-stage__slot-layer:has\(> \.chat-stage-modal-backdrop > \.chat-stage-modal--floating\)\s*\{\s*z-index:\s*(\d+) !important;/;
    const zIndex = Number(css.match(rule)?.[1]);
    // Drawer slots sit at 1000 + order, and the lowest blocking drawer (novel chapters) uses order 20.
    expect(zIndex).toBeGreaterThan(1000);
    expect(zIndex).toBeLessThan(1020);
  });
});
