import { useLayoutEffect, useState, type RefObject } from "react";

import { MOBILE_MAX_VISIBLE_CONTROLS } from "../components/DialogStageMobileControls";

function horizontalPadding(element: HTMLElement): number {
  const style = window.getComputedStyle(element);
  return (
    (Number.parseFloat(style.paddingLeft) || 0) +
    (Number.parseFloat(style.paddingRight) || 0) +
    (Number.parseFloat(style.borderLeftWidth) || 0) +
    (Number.parseFloat(style.borderRightWidth) || 0)
  );
}

/** Widest an icon-only button gets on a phone (the touch target the phone styles give it). */
const MOBILE_CONTROL_SLOT_PX = 48;

/**
 * How many buttons the phone toolbar has room for. The rail never scrolls a button half out of
 * view: whatever does not fit goes into the menu.
 */
export function useMobileInlineSlots({
  enabled,
  railRef,
  rootRef,
  surfaceRef,
}: {
  enabled: boolean;
  railRef: RefObject<HTMLDivElement | null>;
  rootRef: RefObject<HTMLDivElement | null>;
  surfaceRef: RefObject<HTMLDivElement | null>;
}): number {
  const [slots, setSlots] = useState(MOBILE_MAX_VISIBLE_CONTROLS);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!enabled || !root) {
      return;
    }
    // The toolbar layer is as wide as the stage allows; the controls themselves shrink to their buttons.
    const layer = root.closest<HTMLElement>(".dialog-toolbar-layer, .dialog-layer__toolbar") ?? root;
    const measure = () => {
      const surface = surfaceRef.current;
      const rail = railRef.current;
      if (!surface || !rail || layer.clientWidth <= 0) {
        return;
      }
      const layerStyle = window.getComputedStyle(layer);
      const layerPadding =
        (Number.parseFloat(layerStyle.paddingLeft) || 0) + (Number.parseFloat(layerStyle.paddingRight) || 0);
      const gap = Number.parseFloat(window.getComputedStyle(rail).columnGap) || 0;
      const room = layer.clientWidth - layerPadding - horizontalPadding(surface) - horizontalPadding(rail);
      // Icon-only buttons set the pace; a lone labelled menu button is wider than a slot.
      const widths = [...rail.querySelectorAll<HTMLElement>("button")].map((button) => button.offsetWidth);
      const slot = Math.min(MOBILE_CONTROL_SLOT_PX, ...widths.filter((width) => width > 0));
      const fit = Math.floor((room + gap) / (slot + gap));
      const next = Math.max(1, Math.min(MOBILE_MAX_VISIBLE_CONTROLS, fit));
      setSlots((current) => (current === next ? current : next));
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(layer);
    return () => observer.disconnect();
  }, [enabled, railRef, rootRef, surfaceRef]);

  return enabled ? slots : MOBILE_MAX_VISIBLE_CONTROLS;
}
