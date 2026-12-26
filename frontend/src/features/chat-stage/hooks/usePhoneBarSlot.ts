import { useLayoutEffect, useState } from "react";

/** The input bar's slot for the phone bar, in the same stage as the marker. */
export function usePhoneBarSlot(markerRef: { current: HTMLElement | null }, enabled: boolean): HTMLElement | null {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const stage = enabled ? markerRef.current?.closest<HTMLElement>(".chat-stage") : null;
    if (!stage) {
      setSlot(null);
      return;
    }
    const sync = () => {
      const next = stage.querySelector<HTMLElement>(".input-layer__phone-bar");
      setSlot((current) => (current === next ? current : next));
    };
    sync();
    if (typeof MutationObserver === "undefined") {
      return;
    }
    const observer = new MutationObserver(sync);
    observer.observe(stage, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [enabled, markerRef]);
  return enabled ? slot : null;
}
