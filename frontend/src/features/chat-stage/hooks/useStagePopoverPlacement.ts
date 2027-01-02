import { useLayoutEffect, type RefObject } from "react";

const POPOVER_SELECTOR = ".dialog-stage-controls__chat-settings, .dialog-stage-controls__overflow-menu";
const POPOVER_GAP_PX = 8;
const STAGE_EDGE_PX = 8;
const POPOVER_MIN_HEIGHT_PX = 96;

/**
 * Toolbar popovers open upward by default. When the room above the toolbar is too small for the
 * popover and there is more below, it opens downward instead; either way it never grows past the
 * stage edge (it scrolls inside). Sides are published as data-popover-side for the stylesheet.
 */
export function useStagePopoverPlacement(anchorRef: RefObject<HTMLElement | null>, openKey: string | null) {
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const popover = anchor?.querySelector<HTMLElement>(POPOVER_SELECTOR);
    const stage = anchor?.closest<HTMLElement>(".chat-stage");
    if (!anchor || !popover || !stage || !openKey) {
      return;
    }

    const place = () => {
      const anchorRect = anchor.getBoundingClientRect();
      const stageRect = stage.getBoundingClientRect();
      // Rectangles are on-screen pixels; the toolbar may be scaled, so convert back to its own.
      const ratio = anchorRect.width > 0 && anchor.offsetWidth > 0 ? anchor.offsetWidth / anchorRect.width : 1;
      const above = (anchorRect.top - stageRect.top - POPOVER_GAP_PX - STAGE_EDGE_PX) * ratio;
      const below = (stageRect.bottom - anchorRect.bottom - POPOVER_GAP_PX - STAGE_EDGE_PX) * ratio;
      const wanted = popover.scrollHeight;
      const side = wanted > above && below > above ? "down" : "up";
      const room = Math.max(POPOVER_MIN_HEIGHT_PX, Math.floor(side === "down" ? below : above));
      if (popover.dataset.popoverSide !== side) {
        popover.dataset.popoverSide = side;
      }
      const maxHeight = `${room}px`;
      if (popover.style.getPropertyValue("--stage-popover-max-height") !== maxHeight) {
        popover.style.setProperty("--stage-popover-max-height", maxHeight);
      }
    };

    place();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(place);
    observer.observe(stage);
    observer.observe(anchor);
    return () => observer.disconnect();
  }, [anchorRef, openKey]);
}
