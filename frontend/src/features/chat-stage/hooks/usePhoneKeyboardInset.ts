import { useEffect, type RefObject } from "react";

import {
  ANDROID_KEYBOARD_INSET_EVENT,
  getAndroidKeyboardInset,
  isAndroidKeyboardInsetSupported,
} from "../../../shared/desktop/androidNativeBridge";

/** Height the on-screen keyboard covers at the bottom of the phone stage. */
export const PHONE_KEYBOARD_INSET_VAR = "--phone-keyboard-inset";

type VirtualKeyboardLike = EventTarget & {
  overlaysContent: boolean;
  boundingRect: DOMRect;
};

function virtualKeyboardOf(nav: Navigator): VirtualKeyboardLike | null {
  const keyboard = (nav as Navigator & { virtualKeyboard?: VirtualKeyboardLike }).virtualKeyboard;
  return keyboard ?? null;
}

/**
 * On the phone layout the keyboard lays over the page instead of shrinking or panning it, so only the
 * dock (dialog and input) moves up by the keyboard's height; the sprites and background stay put.
 * The height comes from the APK where it reports one (the Android WebView honours `overlaysContent` but
 * leaves the keyboard's geometry empty), else from the VirtualKeyboard API, else from the visual viewport.
 */
export function usePhoneKeyboardInset(stageRef: RefObject<HTMLElement | null>, enabled: boolean) {
  useEffect(() => {
    const stage = stageRef.current;
    if (!enabled || !stage || typeof window === "undefined") {
      return undefined;
    }
    const setInset = (px: number) => {
      const inset = Math.max(0, Math.round(px));
      if (inset > 0) {
        stage.style.setProperty(PHONE_KEYBOARD_INSET_VAR, `${inset}px`);
      } else {
        stage.style.removeProperty(PHONE_KEYBOARD_INSET_VAR);
      }
    };
    const cleanups: Array<() => void> = [];

    const keyboard = virtualKeyboardOf(window.navigator);
    if (keyboard) {
      const previous = keyboard.overlaysContent;
      keyboard.overlaysContent = true;
      cleanups.push(() => {
        keyboard.overlaysContent = previous;
      });
    }

    if (isAndroidKeyboardInsetSupported()) {
      const onNative = (event: Event) => setInset(Number((event as CustomEvent<unknown>).detail) || 0);
      window.addEventListener(ANDROID_KEYBOARD_INSET_EVENT, onNative);
      cleanups.push(() => window.removeEventListener(ANDROID_KEYBOARD_INSET_EVENT, onNative));
      setInset(getAndroidKeyboardInset());
    } else if (keyboard) {
      const onGeometry = () => setInset(keyboard.boundingRect.height);
      keyboard.addEventListener("geometrychange", onGeometry);
      cleanups.push(() => keyboard.removeEventListener("geometrychange", onGeometry));
      onGeometry();
    } else if (window.visualViewport) {
      const viewport = window.visualViewport;
      const onViewport = () => setInset(window.innerHeight - viewport.height - viewport.offsetTop);
      viewport.addEventListener("resize", onViewport);
      viewport.addEventListener("scroll", onViewport);
      cleanups.push(() => {
        viewport.removeEventListener("resize", onViewport);
        viewport.removeEventListener("scroll", onViewport);
      });
      onViewport();
    }

    return () => {
      for (const cleanup of cleanups.reverse()) cleanup();
      setInset(0);
    };
  }, [enabled, stageRef]);
}
