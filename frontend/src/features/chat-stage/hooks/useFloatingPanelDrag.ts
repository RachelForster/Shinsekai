import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

export interface FloatingOffset {
  x: number;
  y: number;
}

export interface FloatingRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface FloatingViewport {
  width: number;
  height: number;
}

const ZERO_OFFSET: FloatingOffset = { x: 0, y: 0 };
const INTERACTIVE_TARGET_SELECTOR =
  "button, input, select, textarea, label, a[href], [role='switch'], [contenteditable]";

function clampAxis(delta: number, start: number, end: number, limit: number): number {
  // Keep the panel inside [0, limit]; when it is larger than the viewport,
  // pin its leading edge so the drag handle stays reachable.
  const lowest = -start;
  const highest = limit - end;
  const clamped = highest < lowest ? lowest : Math.min(highest, Math.max(lowest, delta));
  return clamped + 0; // normalise -0 so React style strings stay stable
}

/**
 * Clamp a proposed translation so a panel measured at `rect` (with `appliedOffset`
 * already applied) stays fully inside the viewport.
 */
export function clampFloatingOffset(
  proposed: FloatingOffset,
  rect: FloatingRect,
  appliedOffset: FloatingOffset,
  viewport: FloatingViewport,
): FloatingOffset {
  const base = {
    left: rect.left - appliedOffset.x,
    top: rect.top - appliedOffset.y,
    right: rect.right - appliedOffset.x,
    bottom: rect.bottom - appliedOffset.y,
  };
  return {
    x: clampAxis(proposed.x, base.left, base.right, viewport.width),
    y: clampAxis(proposed.y, base.top, base.bottom, viewport.height),
  };
}

const FLOATING_FRONT_ATTRIBUTE = "data-floating-front";

/** Mark `panel` as the front-most floating stage panel (CSS raises its layer). */
export function bringFloatingPanelToFront(panel: HTMLElement | null): void {
  if (!panel) {
    return;
  }
  for (const other of panel.ownerDocument.querySelectorAll(`[${FLOATING_FRONT_ATTRIBUTE}="true"]`)) {
    if (other !== panel) {
      other.removeAttribute(FLOATING_FRONT_ATTRIBUTE);
    }
  }
  panel.setAttribute(FLOATING_FRONT_ATTRIBUTE, "true");
}

function currentViewport(): FloatingViewport {
  return { height: window.innerHeight, width: window.innerWidth };
}

interface DragSession {
  pointerId: number;
  startX: number;
  startY: number;
  startOffset: FloatingOffset;
  rect: FloatingRect;
}

/**
 * Pointer-driven dragging for a floating stage panel on desktop (mouse / pen).
 * Touch input is ignored on purpose so phones keep native scrolling. The panel
 * stays inside the viewport, including after window resizes.
 */
export function useFloatingPanelDrag(panelRef: RefObject<HTMLElement | null>, enabled: boolean) {
  const [offset, setOffset] = useState<FloatingOffset>(ZERO_OFFSET);
  const [dragging, setDragging] = useState(false);
  const offsetRef = useRef(offset);
  const sessionRef = useRef<DragSession | null>(null);
  offsetRef.current = offset;

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const reclamp = () => {
      const panel = panelRef.current;
      if (!panel) {
        return;
      }
      const applied = offsetRef.current;
      const next = clampFloatingOffset(applied, panel.getBoundingClientRect(), applied, currentViewport());
      if (next.x !== applied.x || next.y !== applied.y) {
        setOffset(next);
      }
    };
    window.addEventListener("resize", reclamp);
    return () => window.removeEventListener("resize", reclamp);
  }, [enabled, panelRef]);

  const endDrag = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const session = sessionRef.current;
    if (!session || session.pointerId !== event.pointerId) {
      return;
    }
    sessionRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }, []);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const panel = panelRef.current;
      // Desktop only: touch keeps native scrolling and the panel stays put on phones.
      if (!enabled || !panel || event.pointerType === "touch" || event.button !== 0) {
        return;
      }
      if (event.target instanceof Element && event.target.closest(INTERACTIVE_TARGET_SELECTOR)) {
        return;
      }
      event.preventDefault();
      sessionRef.current = {
        pointerId: event.pointerId,
        rect: panel.getBoundingClientRect(),
        startOffset: offsetRef.current,
        startX: event.clientX,
        startY: event.clientY,
      };
      setDragging(true);
      event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    [enabled, panelRef],
  );

  const onPointerMove = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const session = sessionRef.current;
    if (!session || session.pointerId !== event.pointerId) {
      return;
    }
    const proposed = {
      x: session.startOffset.x + event.clientX - session.startX,
      y: session.startOffset.y + event.clientY - session.startY,
    };
    setOffset(clampFloatingOffset(proposed, session.rect, session.startOffset, currentViewport()));
  }, []);

  return {
    dragging,
    handleProps: enabled ? { onPointerCancel: endDrag, onPointerDown, onPointerMove, onPointerUp: endDrag } : {},
    offset,
  };
}
