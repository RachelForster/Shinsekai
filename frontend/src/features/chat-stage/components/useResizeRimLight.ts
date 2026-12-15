import { useEffect, type RefObject } from "react";

import { computeCornerProximity, type CornerProximityPoint, type SolidUiResizeCorner } from "./resizeRimProximity";

const TRANSPARENT_HOST_SELECTOR =
  '.chat-stage-window[data-standalone-desktop="true"] .chat-stage[data-background="transparent"]:not([data-mini-avatar="true"])';

/**
 * Return whether the resize rim light should track the cursor for this element:
 * strictly standalone desktop windows with a transparent stage background (non-mini-avatar),
 * and not on an auto-hidden input bar while collapsed.
 */
export function isTransparentResizeHostActive(element: HTMLElement | null): boolean {
  if (!element) {
    return false;
  }
  const stage = element.closest<HTMLElement>(TRANSPARENT_HOST_SELECTOR);
  if (!stage) {
    return false;
  }
  const inputLayer = element.closest<HTMLElement>(".input-layer");
  if (inputLayer && inputLayer.dataset.autoHide === "true" && inputLayer.dataset.visible === "false") {
    return false;
  }
  return true;
}

function clearRimStyles(rim: HTMLElement) {
  rim.style.removeProperty("--rim-x");
  rim.style.removeProperty("--rim-y");
  rim.style.removeProperty("--rim-scale");
  rim.style.removeProperty("--rim-opacity");
  delete rim.dataset.engaged;
}

/**
 * Drive the border proximity rim light on an `.solid-ui-resize-rim` element via CSS custom
 * properties in a `requestAnimationFrame` loop, attaching listeners only while the transparent
 * standalone desktop stage host is active.
 */
export function useResizeRimLight(rimRef: RefObject<HTMLSpanElement | null>, corners: readonly SolidUiResizeCorner[]) {
  useEffect(() => {
    const rim = rimRef.current;
    if (!rim) {
      return;
    }

    let rafId: number | null = null;
    let latestPoint: CornerProximityPoint | null = null;
    let listening = false;
    let lit = false;

    const cancelPendingFrame = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const resetRim = () => {
      cancelPendingFrame();
      latestPoint = null;
      if (lit) {
        clearRimStyles(rim);
        lit = false;
      }
    };

    const flush = () => {
      rafId = null;
      if (!latestPoint || !isTransparentResizeHostActive(rim)) {
        if (lit) {
          clearRimStyles(rim);
          lit = false;
        }
        return;
      }

      const rect = rim.getBoundingClientRect();
      const state = computeCornerProximity(
        latestPoint,
        rect,
        { width: rim.offsetWidth, height: rim.offsetHeight },
        corners,
      );

      if (state.opacity <= 0.001) {
        if (lit) {
          clearRimStyles(rim);
          lit = false;
        }
        return;
      }

      rim.style.setProperty("--rim-x", `${state.x.toFixed(1)}px`);
      rim.style.setProperty("--rim-y", `${state.y.toFixed(1)}px`);
      rim.style.setProperty("--rim-opacity", state.opacity.toFixed(3));
      rim.style.setProperty("--rim-scale", state.scale.toFixed(3));
      if (state.engaged) {
        rim.dataset.engaged = "true";
      } else {
        delete rim.dataset.engaged;
      }
      lit = true;
    };

    const handlePointerMove = (event: PointerEvent) => {
      latestPoint = { x: event.clientX, y: event.clientY };
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flush);
      }
    };

    const handleDeactivate = () => {
      resetRim();
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        resetRim();
      }
    };

    const attachListeners = () => {
      if (listening) {
        return;
      }
      window.addEventListener("pointermove", handlePointerMove, { passive: true });
      window.addEventListener("blur", handleDeactivate);
      document.addEventListener("mouseleave", handleDeactivate);
      document.addEventListener("visibilitychange", handleVisibilityChange);
      listening = true;
    };

    const detachListeners = () => {
      if (!listening) {
        return;
      }
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("blur", handleDeactivate);
      document.removeEventListener("mouseleave", handleDeactivate);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      listening = false;
    };

    const syncListeners = () => {
      if (isTransparentResizeHostActive(rim)) {
        attachListeners();
        return;
      }
      detachListeners();
      resetRim();
    };

    const observer = new MutationObserver(syncListeners);
    const stageWindow = rim.closest<HTMLElement>(".chat-stage-window");
    const stage = rim.closest<HTMLElement>(".chat-stage");
    const inputLayer = rim.closest<HTMLElement>(".input-layer");

    if (stageWindow) {
      observer.observe(stageWindow, { attributeFilter: ["data-standalone-desktop"], attributes: true });
    }
    if (stage) {
      observer.observe(stage, { attributeFilter: ["data-background", "data-mini-avatar"], attributes: true });
    }
    if (inputLayer) {
      observer.observe(inputLayer, { attributeFilter: ["data-auto-hide", "data-visible"], attributes: true });
    }

    syncListeners();

    return () => {
      observer.disconnect();
      detachListeners();
      cancelPendingFrame();
      latestPoint = null;
      clearRimStyles(rim);
      lit = false;
    };
  }, [rimRef, corners]);
}
