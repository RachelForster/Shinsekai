import { useEffect, type RefObject } from "react";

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
 * Where the VirtualKeyboard API is missing, the inset comes from the visual viewport.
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

    const keyboard = virtualKeyboardOf(window.navigator);
    if (keyboard) {
      const previous = keyboard.overlaysContent;
      keyboard.overlaysContent = true;
      const onGeometry = () => setInset(keyboard.boundingRect.height);
      keyboard.addEventListener("geometrychange", onGeometry);
      onGeometry();
      return () => {
        keyboard.removeEventListener("geometrychange", onGeometry);
        keyboard.overlaysContent = previous;
        setInset(0);
      };
    }

    const viewport = window.visualViewport;
    if (!viewport) {
      return undefined;
    }
    const onViewport = () => setInset(window.innerHeight - viewport.height - viewport.offsetTop);
    viewport.addEventListener("resize", onViewport);
    viewport.addEventListener("scroll", onViewport);
    onViewport();
    return () => {
      viewport.removeEventListener("resize", onViewport);
      viewport.removeEventListener("scroll", onViewport);
      setInset(0);
    };
  }, [enabled, stageRef]);
}
