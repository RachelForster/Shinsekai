import { useEffect, type RefObject } from "react";

export function useDismissableLayer({
  active,
  onDismiss,
  rootRef,
}: {
  active: boolean;
  onDismiss: () => void;
  rootRef: RefObject<HTMLElement | null>;
}) {
  useEffect(() => {
    if (!active) {
      return;
    }
    const handlePointerDown = (event: globalThis.PointerEvent) => {
      // A layer shown elsewhere in the page (a phone page of this layer's content) still belongs to it.
      const target = event.target as Element | null;
      if (target?.closest?.('[data-dismissable-layer-keep="true"]')) {
        return;
      }
      if (!rootRef.current?.contains(target)) {
        onDismiss();
      }
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        onDismiss();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [active, onDismiss, rootRef]);
}
