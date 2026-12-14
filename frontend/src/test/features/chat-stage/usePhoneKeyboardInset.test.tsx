import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { usePhoneKeyboardInset } from "../../../features/chat-stage/hooks/usePhoneKeyboardInset";

class FakeKeyboard extends EventTarget {
  overlaysContent = false;
  boundingRect = new DOMRect(0, 0, 0, 0);
}

function installKeyboard() {
  const keyboard = new FakeKeyboard();
  Object.defineProperty(window.navigator, "virtualKeyboard", { configurable: true, value: keyboard });
  return keyboard;
}

afterEach(() => {
  Reflect.deleteProperty(window.navigator, "virtualKeyboard");
});

describe("usePhoneKeyboardInset", () => {
  it("lays the keyboard over the phone stage and exposes its height to the dock", () => {
    const keyboard = installKeyboard();
    const stage = document.createElement("main");
    const { unmount } = renderHook(() => usePhoneKeyboardInset({ current: stage }, true));

    expect(keyboard.overlaysContent).toBe(true);
    keyboard.boundingRect = new DOMRect(0, 500, 400, 320);
    keyboard.dispatchEvent(new Event("geometrychange"));
    expect(stage.style.getPropertyValue("--phone-keyboard-inset")).toBe("320px");

    keyboard.boundingRect = new DOMRect(0, 0, 0, 0);
    keyboard.dispatchEvent(new Event("geometrychange"));
    expect(stage.style.getPropertyValue("--phone-keyboard-inset")).toBe("");

    unmount();
    expect(keyboard.overlaysContent).toBe(false);
  });

  it("leaves the keyboard alone outside the phone layout", () => {
    const keyboard = installKeyboard();
    const stage = document.createElement("main");
    renderHook(() => usePhoneKeyboardInset({ current: stage }, false));

    expect(keyboard.overlaysContent).toBe(false);
    keyboard.boundingRect = new DOMRect(0, 500, 400, 320);
    keyboard.dispatchEvent(new Event("geometrychange"));
    expect(stage.style.getPropertyValue("--phone-keyboard-inset")).toBe("");
  });
});
