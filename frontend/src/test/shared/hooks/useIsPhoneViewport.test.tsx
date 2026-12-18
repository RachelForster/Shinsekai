import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useIsPhoneViewport } from "../../../shared/hooks/useIsPhoneViewport";

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubViewport(phone: boolean, legacy = false) {
  const listeners = new Set<() => void>();
  const add = (listener: () => void) => listeners.add(listener);
  const remove = (listener: () => void) => listeners.delete(listener);
  const query = {
    matches: phone,
    ...(legacy
      ? { addListener: add, removeListener: remove }
      : {
          addEventListener: (_type: string, listener: () => void) => add(listener),
          removeEventListener: (_type: string, listener: () => void) => remove(listener),
        }),
  };
  vi.stubGlobal("matchMedia", () => query);
  return {
    listeners,
    resize(next: boolean) {
      query.matches = next;
      act(() => listeners.forEach((listener) => listener()));
    },
  };
}

describe("useIsPhoneViewport", () => {
  it.each([
    ["current", false],
    ["older", true],
  ])("follows the window's width in %s browsers and stops listening when removed", (_name, legacy) => {
    const viewport = stubViewport(true, legacy);
    const { result, unmount } = renderHook(() => useIsPhoneViewport());
    expect(result.current).toBe(true);

    viewport.resize(false);
    expect(result.current).toBe(false);

    unmount();
    expect(viewport.listeners.size).toBe(0);
  });

  it("counts as a desktop where the width cannot be queried", () => {
    vi.stubGlobal("matchMedia", undefined);
    const { result } = renderHook(() => useIsPhoneViewport());
    expect(result.current).toBe(false);
  });
});
