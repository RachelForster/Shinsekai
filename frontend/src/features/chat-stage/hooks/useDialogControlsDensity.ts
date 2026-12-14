import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";

export type DialogControlsDensity = "full" | "tight" | "compact";

function surfaceHorizontalChrome(surface: HTMLElement): number {
  const style = window.getComputedStyle(surface);
  return (
    (Number.parseFloat(style.paddingLeft) || 0) +
    (Number.parseFloat(style.paddingRight) || 0) +
    (Number.parseFloat(style.borderLeftWidth) || 0) +
    (Number.parseFloat(style.borderRightWidth) || 0)
  );
}

function resolveToolbarAvailableWidth(root: HTMLElement): number {
  const container = root.closest<HTMLElement>(".dialog-toolbar-layer, .dialog-layer__toolbar") ?? root.parentElement;
  const paddingX = container
    ? (() => {
        const style = window.getComputedStyle(container);
        return (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
      })()
    : 0;
  if (container) {
    const maxWidth = Number.parseFloat(window.getComputedStyle(container).maxWidth);
    if (Number.isFinite(maxWidth) && maxWidth > 0) {
      return Math.max(0, maxWidth - paddingX);
    }
  }
  const stage = root.closest<HTMLElement>(".chat-stage");
  if (stage && stage.clientWidth > 0) {
    const stageStyle = window.getComputedStyle(stage);
    const safeX =
      Number.parseFloat(stageStyle.getPropertyValue("--stage-safe-x")) || (stage.clientWidth <= 860 ? 12 : 24);
    const scale = Number.parseFloat(stageStyle.getPropertyValue("--chat-toolbar-runtime-scale")) || 1;
    return Math.max(0, (stage.clientWidth - 2 * safeX) / Math.max(0.5, scale) - paddingX);
  }
  if (container && container.clientWidth > 0) {
    return Math.max(0, container.clientWidth - paddingX);
  }
  return root.clientWidth;
}

export function useDialogControlsDensity({
  collapsed = false,
  hidden,
  railRef,
  rootRef,
  surfaceRef,
}: {
  /** The rail currently holds only the menu button, so its own width says nothing about the full set. */
  collapsed?: boolean;
  hidden: boolean;
  railRef: RefObject<HTMLDivElement | null>;
  rootRef: RefObject<HTMLDivElement | null>;
  surfaceRef: RefObject<HTMLDivElement | null>;
}) {
  const [compactPluginCollapse, setCompactPluginCollapse] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const metricsRef = useRef<{
    compactWidth: number;
    density: DialogControlsDensity;
    fullWidth: number;
    signature: string;
    tightWidth: number;
  }>({
    compactWidth: 0,
    density: "full",
    fullWidth: 0,
    signature: "",
    tightWidth: 0,
  });

  const syncDensity = useCallback(
    (forceRemeasure = false) => {
      const root = rootRef.current;
      const surface = surfaceRef.current;
      const rail = railRef.current;
      if (!root || !surface || !rail) {
        return;
      }
      const signature = `${rail.childElementCount}:${rail.textContent ?? ""}`;
      // While collapsed the last widths measured for the full set stay in force.
      if (collapsed) {
        const availableWidth = resolveToolbarAvailableWidth(root);
        const { compactWidth } = metricsRef.current;
        const stillOverflowing = availableWidth > 0 && compactWidth > 0 && compactWidth > availableWidth;
        setOverflowing((current) => (current === stillOverflowing ? current : stillOverflowing));
        metricsRef.current.density = "full";
        root.dataset.density = "full";
        return;
      }
      if (forceRemeasure || metricsRef.current.signature !== signature || metricsRef.current.fullWidth === 0) {
        root.dataset.density = "full";
        const rawFull = rail.scrollWidth;
        const fullWidth = rawFull > 0 ? Math.ceil(rawFull + surfaceHorizontalChrome(surface)) : 0;
        let tightWidth = 0;
        let compactWidth = 0;
        if (fullWidth > 0) {
          root.dataset.density = "tight";
          tightWidth = Math.ceil(rail.scrollWidth + surfaceHorizontalChrome(surface));
          // Compact drops the labels and shrinks the buttons, so it can fit where tight does not.
          root.dataset.density = "compact";
          compactWidth = Math.ceil(rail.scrollWidth + surfaceHorizontalChrome(surface));
        }
        metricsRef.current.signature = signature;
        metricsRef.current.fullWidth = fullWidth;
        metricsRef.current.tightWidth = tightWidth;
        metricsRef.current.compactWidth = compactWidth;
      }

      const availableWidth = resolveToolbarAvailableWidth(root);
      const nextCollapse = availableWidth > 0 && availableWidth <= 560;
      setCompactPluginCollapse((current) => (current === nextCollapse ? current : nextCollapse));

      const { compactWidth, fullWidth, tightWidth } = metricsRef.current;
      let nextDensity: DialogControlsDensity = "full";
      if (availableWidth > 0 && fullWidth > 0) {
        if (fullWidth <= availableWidth) {
          nextDensity = "full";
        } else if (tightWidth <= availableWidth) {
          nextDensity = "tight";
        } else {
          nextDensity = "compact";
        }
      }
      metricsRef.current.density = nextDensity;
      root.dataset.density = nextDensity;
      // Not even the label-less row fits: the caller folds the whole toolbar into one button.
      const nextOverflowing = nextDensity === "compact" && compactWidth > availableWidth;
      setOverflowing((current) => (current === nextOverflowing ? current : nextOverflowing));
    },
    [collapsed, railRef, rootRef, surfaceRef],
  );

  useLayoutEffect(() => {
    if (!hidden) {
      syncDensity();
    }
  });

  useLayoutEffect(() => {
    if (hidden) {
      return;
    }
    const root = rootRef.current;
    const rail = railRef.current;
    if (!root || !rail) {
      return;
    }
    let cancelled = false;
    const handleResize = () => {
      if (!cancelled) {
        syncDensity(false);
      }
    };
    const observeTarget =
      root.closest<HTMLElement>(".chat-stage") ??
      root.closest<HTMLElement>(".dialog-toolbar-layer, .dialog-layer__toolbar") ??
      root.parentElement;
    const resizeObserver = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(handleResize);
    if (observeTarget) {
      resizeObserver?.observe(observeTarget);
    }
    const mutationObserver =
      typeof MutationObserver === "undefined"
        ? undefined
        : new MutationObserver(() => {
            if (!cancelled) {
              syncDensity(!collapsed);
            }
          });
    mutationObserver?.observe(rail, { characterData: true, childList: true, subtree: true });
    window.addEventListener("resize", handleResize);
    void document.fonts?.ready?.then(() => {
      if (!cancelled) {
        syncDensity(!collapsed);
      }
    });
    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener("resize", handleResize);
    };
  }, [collapsed, hidden, railRef, rootRef, syncDensity]);

  return {
    compactPluginCollapse,
    initialDensity: metricsRef.current.density,
    overflowing,
  };
}
