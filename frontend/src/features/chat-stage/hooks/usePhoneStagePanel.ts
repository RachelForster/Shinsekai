import { useEffect, useRef, type RefObject } from "react";

import { useDismissOnBack } from "../../../shared/hooks/useDismissOnBack";

/**
 * A panel that covers the stage of a phone: it takes the focus while it is open, gives it back when it
 * closes, and closes with Escape or the Android back button. Does nothing while `active` is false.
 */
export function usePhoneStagePanel(focusRef: RefObject<HTMLElement | null>, active: boolean, onClose?: () => void) {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useDismissOnBack(active, () => closeRef.current?.());

  useEffect(() => {
    if (!active) {
      return undefined;
    }
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    focusRef.current?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.stopPropagation();
        closeRef.current?.();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previous?.focus({ preventScroll: true });
    };
  }, [active, focusRef]);
}
