import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";

import {
  createEmptyToolbarDensityMetrics,
  resolveDesktopToolbarLayout,
  type DesktopToolbarLayoutPlan,
  type PriorityControlItem,
  type ToolbarDensityMetrics,
} from "./dialogControlsLayout";
import {
  measureAllDensities,
  OBSTACLE_SELECTORS,
  readToolbarStyleSignature,
  resolveToolbarAvailableWidth,
} from "./dialogControlsMeasurement";

export {
  type DesktopToolbarLayoutPlan,
  type DialogControlsDensity,
  type PriorityControlItem,
} from "./dialogControlsLayout";
export { resolveToolbarAvailableWidth } from "./dialogControlsMeasurement";

const EMPTY_CONTROLS: readonly PriorityControlItem[] = [];

function sameStringArray(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function sameLayoutPlan(left: DesktopToolbarLayoutPlan, right: DesktopToolbarLayoutPlan): boolean {
  return (
    left.density === right.density &&
    left.overflowing === right.overflowing &&
    left.foldPlugins === right.foldPlugins &&
    left.compactPluginCollapse === right.compactPluginCollapse &&
    sameStringArray(left.inlineIds, right.inlineIds) &&
    sameStringArray(left.overflowIds, right.overflowIds)
  );
}

interface DensityLayoutState {
  measuredKey: string;
  plan: DesktopToolbarLayoutPlan;
}

export function useDialogControlsDensity({
  collapsed = false,
  controls = EMPTY_CONTROLS,
  controlsSignature = "",
  hasPlugins = false,
  hidden,
  mobile = false,
  railRef,
  rootRef,
  surfaceRef,
}: {
  /** Forced full collapse (e.g. while dialogue choices are displayed). */
  collapsed?: boolean;
  /** Ordered desktop controls with explicit priorities. */
  controls?: readonly PriorityControlItem[];
  /** Changes whenever control ids, labels, priorities, or plugin list change and require re-measuring. */
  controlsSignature?: string;
  /** Whether chat-dialog-actions plugin items are present. */
  hasPlugins?: boolean;
  hidden: boolean;
  /** Phone/mobile mode uses its own slot partition instead of desktop priority folding. */
  mobile?: boolean;
  railRef: RefObject<HTMLDivElement | null>;
  rootRef: RefObject<HTMLDivElement | null>;
  surfaceRef: RefObject<HTMLDivElement | null>;
}) {
  const active = !hidden && !mobile && !collapsed;
  const [styleRevision, setStyleRevision] = useState(0);
  const targetMeasureKey = active && controls.length > 0 ? `${controlsSignature}::${styleRevision}` : "";

  const [state, setState] = useState<DensityLayoutState>(() => ({
    measuredKey: "",
    plan: {
      compactPluginCollapse: false,
      density: "full",
      foldPlugins: false,
      inlineIds: controls.map((item) => item.id),
      overflowIds: [],
      overflowing: false,
    },
  }));

  const metricsRef = useRef<{
    hadZeroWidth: boolean;
    measuredKey: string;
    metrics: ToolbarDensityMetrics;
    railSignature: string;
    styleSignature: string;
  }>({
    hadZeroWidth: true,
    measuredKey: "",
    metrics: createEmptyToolbarDensityMetrics(),
    railSignature: "",
    styleSignature: "",
  });

  const controlsRef = useRef(controls);
  controlsRef.current = controls;
  const hasPluginsRef = useRef(hasPlugins);
  hasPluginsRef.current = hasPlugins;
  const targetKeyRef = useRef(targetMeasureKey);
  targetKeyRef.current = targetMeasureKey;
  const stateRef = useRef(state);
  stateRef.current = state;

  const evaluateLayout = useCallback(
    (forceRemeasure = false) => {
      const root = rootRef.current;
      const surface = surfaceRef.current;
      const rail = railRef.current;
      if (!root || !surface || !rail || hidden || mobile) {
        return;
      }

      if (collapsed) {
        root.dataset.density = "full";
        return;
      }

      const currentControls = controlsRef.current;
      const currentTargetKey = targetKeyRef.current;
      const styleSignature = readToolbarStyleSignature(root);
      const railSignature = `${rail.childElementCount}:${rail.textContent ?? ""}`;
      const isManagedMode = currentControls.length > 0;

      if (isManagedMode) {
        const needsNewMeasurePass =
          forceRemeasure ||
          (metricsRef.current.measuredKey === currentTargetKey &&
            metricsRef.current.styleSignature !== "" &&
            metricsRef.current.styleSignature !== styleSignature) ||
          (metricsRef.current.hadZeroWidth &&
            rail.scrollWidth > 0 &&
            metricsRef.current.measuredKey === currentTargetKey);

        if (needsNewMeasurePass) {
          setStyleRevision((revision) => revision + 1);
          return;
        }

        if (metricsRef.current.measuredKey !== currentTargetKey) {
          const hasControlMarkers = Boolean(rail.querySelector("[data-control-id]"));
          const allButtonsMounted =
            !hasControlMarkers ||
            currentControls.every((item) => Boolean(rail.querySelector(`[data-control-id="${item.id}"]`)));
          if (!allButtonsMounted) {
            return;
          }
          const measured = measureAllDensities(root, surface, rail);
          metricsRef.current.metrics = measured;
          metricsRef.current.measuredKey = currentTargetKey;
          metricsRef.current.styleSignature = styleSignature;
          metricsRef.current.hadZeroWidth = measured.full.totalWidth === 0;
        }
      } else {
        const shouldRemeasureLegacy =
          forceRemeasure ||
          metricsRef.current.railSignature !== railSignature ||
          metricsRef.current.styleSignature !== styleSignature ||
          (metricsRef.current.hadZeroWidth && rail.scrollWidth > 0);
        if (shouldRemeasureLegacy) {
          const measured = measureAllDensities(root, surface, rail);
          metricsRef.current.metrics = measured;
          metricsRef.current.railSignature = railSignature;
          metricsRef.current.styleSignature = styleSignature;
          metricsRef.current.hadZeroWidth = measured.full.totalWidth === 0;
        }
      }

      const availableWidth = resolveToolbarAvailableWidth(root, surface);
      const nextPlan = resolveDesktopToolbarLayout({
        availableWidth,
        hasPlugins: hasPluginsRef.current,
        items: currentControls,
        metrics: metricsRef.current.metrics,
      });

      root.dataset.density = nextPlan.density;
      if (stateRef.current.measuredKey !== currentTargetKey || !sameLayoutPlan(stateRef.current.plan, nextPlan)) {
        const nextState: DensityLayoutState = { measuredKey: currentTargetKey, plan: nextPlan };
        stateRef.current = nextState;
        setState(nextState);
      }
    },
    [collapsed, hidden, mobile, railRef, rootRef, surfaceRef],
  );

  useLayoutEffect(() => {
    if (!hidden && !mobile) {
      evaluateLayout(false);
    }
  }, [collapsed, controlsSignature, evaluateLayout, hasPlugins, hidden, mobile, styleRevision]);

  useLayoutEffect(() => {
    if (hidden || mobile) {
      return;
    }
    const root = rootRef.current;
    const rail = railRef.current;
    if (!root || !rail) {
      return;
    }
    let cancelled = false;
    const handleViewportOrObstacleChange = () => {
      if (!cancelled) {
        evaluateLayout(false);
      }
    };
    const handleFontReady = () => {
      if (!cancelled) {
        evaluateLayout(true);
      }
    };

    const stage = root.closest<HTMLElement>(".chat-stage");
    const container = root.closest<HTMLElement>(".dialog-toolbar-layer, .dialog-layer__toolbar") ?? root.parentElement;
    const resizeObserver =
      typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(handleViewportOrObstacleChange);
    const observed = new Set<Element>();
    const syncObserved = () => {
      if (!resizeObserver) {
        return;
      }
      const targets: Element[] = [];
      if (stage) {
        targets.push(stage);
        for (const el of stage.querySelectorAll(OBSTACLE_SELECTORS)) {
          targets.push(el);
        }
        const dialog = stage.querySelector(".dialog-layer");
        if (dialog) targets.push(dialog);
      } else if (container) {
        targets.push(container);
      }
      const changed = targets.length !== observed.size || targets.some((target) => !observed.has(target));
      if (!changed) {
        return;
      }
      resizeObserver.disconnect();
      observed.clear();
      for (const target of targets) {
        resizeObserver.observe(target);
        observed.add(target);
      }
    };
    syncObserved();

    // React to dock CSS variable updates (e.g. --chat-dock-name-reach, windowScale, theme switch) on .chat-stage.
    const stageAttrObserver =
      stage && typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            if (!cancelled) {
              evaluateLayout(false);
            }
          })
        : undefined;
    stageAttrObserver?.observe(stage!, {
      attributeFilter: ["style", "data-stage-tier", "data-desktop-dock", "data-phone-layout"],
      attributes: true,
    });

    // React when obstacles (e.g. character nameplate or speaker portrait) mount or unmount in the dialog stack.
    const dialogStack = stage?.querySelector<HTMLElement>(".dialog-stack");
    const dialogStackObserver =
      dialogStack && typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            if (!cancelled) {
              syncObserved();
              evaluateLayout(false);
            }
          })
        : undefined;
    dialogStackObserver?.observe(dialogStack!, { childList: true, subtree: true });

    const railObserver =
      typeof MutationObserver === "undefined"
        ? undefined
        : new MutationObserver(() => {
            if (!cancelled && controlsRef.current.length === 0) {
              evaluateLayout(true);
            }
          });
    railObserver?.observe(rail, { characterData: true, childList: true, subtree: true });

    window.addEventListener("resize", handleViewportOrObstacleChange);
    if (document.fonts && document.fonts.status !== "loaded") {
      void document.fonts.ready.then(handleFontReady);
    }
    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      stageAttrObserver?.disconnect();
      dialogStackObserver?.disconnect();
      railObserver?.disconnect();
      window.removeEventListener("resize", handleViewportOrObstacleChange);
    };
  }, [evaluateLayout, hidden, mobile, railRef, rootRef]);

  const measuring = Boolean(targetMeasureKey) && state.measuredKey !== targetMeasureKey;
  const inlineIds = measuring ? controls.map((item) => item.id) : state.plan.inlineIds;
  const overflowIds = measuring ? [] : state.plan.overflowIds;

  return {
    // Plugin buttons are measured at full size, or a wider row would be judged by their folded width.
    compactPluginCollapse: measuring ? false : state.plan.compactPluginCollapse,
    density: state.plan.density,
    foldPlugins: measuring ? false : state.plan.foldPlugins,
    initialDensity: state.plan.density,
    inlineIds,
    measuring,
    overflowIds,
    overflowing: measuring ? false : state.plan.overflowing,
  };
}
