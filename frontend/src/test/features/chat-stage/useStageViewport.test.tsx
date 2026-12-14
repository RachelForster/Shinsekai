import { renderHook } from "@testing-library/react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../shared/desktop/desktopApi", () => ({ isTauriDesktop: () => false }));

import { useStageViewport } from "../../../features/chat-stage/hooks/useStageViewport";

function resizeWindowTo(width: number) {
  act(() => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    window.dispatchEvent(new Event("resize"));
  });
}

describe("useStageViewport resize flag", () => {
  const initialWidth = window.innerWidth;
  let stage: HTMLDivElement;
  // A stable ref, as in the component: a new ref object per render would re-run the effect.
  let stageRef: { current: HTMLDivElement | null };

  beforeEach(() => {
    vi.useFakeTimers();
    stage = document.createElement("div");
    stageRef = { current: stage };
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: initialWidth });
  });

  it("flags the stage while its size keeps changing and clears the flag once it settles", () => {
    renderHook(() => useStageViewport(stageRef));
    expect(stage.dataset.stageResizing).toBeUndefined();

    resizeWindowTo(initialWidth + 40);
    expect(stage.dataset.stageResizing).toBe("true");

    act(() => vi.advanceTimersByTime(120));
    resizeWindowTo(initialWidth + 80);
    act(() => vi.advanceTimersByTime(120));
    expect(stage.dataset.stageResizing).toBe("true");

    act(() => vi.advanceTimersByTime(80));
    expect(stage.dataset.stageResizing).toBeUndefined();
  });

  it("ignores resize events that do not change the size", () => {
    renderHook(() => useStageViewport(stageRef));

    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(stage.dataset.stageResizing).toBeUndefined();
  });

  it("clears the flag when the stage unmounts mid-resize", () => {
    const { unmount } = renderHook(() => useStageViewport(stageRef));
    resizeWindowTo(initialWidth + 40);
    expect(stage.dataset.stageResizing).toBe("true");

    unmount();
    expect(stage.dataset.stageResizing).toBeUndefined();
  });
});
