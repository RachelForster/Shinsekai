import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { AGENT_WORK_WINDOW_KEY, useAgentWorkWindow } from "../../../features/chat-stage/hooks/useAgentWorkWindow";

describe("agent work window", () => {
  beforeEach(() => window.localStorage.removeItem(AGENT_WORK_WINDOW_KEY));

  it("starts closed, and opens and closes on request", () => {
    const { result } = renderHook(() => useAgentWorkWindow());
    expect(result.current.isOpen).toBe(false);
    act(() => result.current.open());
    expect(result.current.isOpen).toBe(true);
    act(() => result.current.close());
    expect(result.current.isOpen).toBe(false);
  });

  it("remembers a toolbar close with no running task on returning to the stage", () => {
    const first = renderHook(() => useAgentWorkWindow());
    act(() => first.result.current.open());
    act(() => first.result.current.close());
    first.unmount();
    const next = renderHook(() => useAgentWorkWindow());
    act(() => next.result.current.show());
    expect(next.result.current.isOpen).toBe(false);
  });

  it("stays closed for later tasks once closed during work, until the user opens it again", () => {
    const first = renderHook(() => useAgentWorkWindow());
    act(() => first.result.current.show());
    act(() => first.result.current.close());
    act(() => first.result.current.show());
    expect(first.result.current.isOpen).toBe(false);
    first.unmount();

    const second = renderHook(() => useAgentWorkWindow());
    act(() => second.result.current.show());
    expect(second.result.current.isOpen).toBe(false);
    act(() => second.result.current.open());
    expect(second.result.current.isOpen).toBe(true);
    second.unmount();

    const third = renderHook(() => useAgentWorkWindow());
    expect(third.result.current.isOpen).toBe(false);
    act(() => third.result.current.show());
    expect(third.result.current.isOpen).toBe(true);
  });

  it("respects the latest manual choice when another stage changed it", () => {
    const first = renderHook(() => useAgentWorkWindow());
    act(() => first.result.current.open());
    act(() => first.result.current.close());
    const other = renderHook(() => useAgentWorkWindow());
    act(() => other.result.current.open());
    act(() => first.result.current.show());
    expect(first.result.current.isOpen).toBe(true);
  });
});
