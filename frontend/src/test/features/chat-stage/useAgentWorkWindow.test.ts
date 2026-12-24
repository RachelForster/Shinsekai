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

  it("opens by itself for the next task when it was closed with nothing running", () => {
    const { result } = renderHook(() => useAgentWorkWindow());
    act(() => result.current.show());
    expect(result.current.isOpen).toBe(true);
    act(() => result.current.close(false));
    act(() => result.current.show());
    expect(result.current.isOpen).toBe(true);
  });

  it("stays closed for later tasks once closed during work, until the user opens it again", () => {
    const first = renderHook(() => useAgentWorkWindow());
    act(() => first.result.current.show());
    act(() => first.result.current.close(true));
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
});
