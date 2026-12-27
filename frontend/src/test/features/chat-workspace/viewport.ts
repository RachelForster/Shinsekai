import { act } from "@testing-library/react";
import { vi } from "vitest";

/** Stands in for the browser's width queries: starts phone-sized or wide, and can be turned while a page is shown. */
export function stubViewport(startsAsPhone: boolean) {
  let phone = startsAsPhone;
  const listeners = new Set<() => void>();
  vi.stubGlobal("matchMedia", (media: string) => ({
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    get matches() {
      return media === "(max-width: 760px)" && phone;
    },
    media,
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  }));
  return {
    turnTo(shape: "phone" | "wide") {
      phone = shape === "phone";
      act(() => listeners.forEach((listener) => listener()));
    },
  };
}
