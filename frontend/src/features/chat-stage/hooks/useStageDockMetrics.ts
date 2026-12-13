import { type RefObject, useLayoutEffect } from "react";

export const STAGE_INPUT_HEIGHT_VAR = "--chat-stage-input-actual-height";
export const STAGE_DOCK_TOP_VAR = "--chat-dock-top-offset";

/** Elements stacked above the input whose highest edge the toolbar has to clear (plugin pills included). */
const DOCK_TOP_SELECTORS = [
  ".dialog-stack",
  ".dialog-layer__name",
  ".options-layer",
  '.dialog-layer .plugin-slot[data-plugin-slot="chat-output"]',
];

/** Rectangles are in screen pixels; a stage shown scaled down (the theme preview) lays out in its own. */
export function stageLayoutRatio(stage: HTMLElement, stageRect: DOMRect): number {
  return stageRect.width > 0 && stage.offsetWidth > 0 ? stage.offsetWidth / stageRect.width : 1;
}

function measureDock(stage: HTMLElement) {
  const stageRect = stage.getBoundingClientRect();
  const ratio = stageLayoutRatio(stage, stageRect);
  const input = stage.querySelector(".input-layer");
  if (input) {
    stage.style.setProperty(STAGE_INPUT_HEIGHT_VAR, `${Math.ceil(input.getBoundingClientRect().height * ratio)}px`);
  } else {
    stage.style.removeProperty(STAGE_INPUT_HEIGHT_VAR);
  }
  const stageBottom = stageRect.bottom;
  let highestTop = Number.POSITIVE_INFINITY;
  for (const element of stage.querySelectorAll(DOCK_TOP_SELECTORS.join(","))) {
    const rect = element.getBoundingClientRect();
    if (rect.height > 0) {
      highestTop = Math.min(highestTop, rect.top);
    }
  }
  if (Number.isFinite(highestTop)) {
    stage.style.setProperty(STAGE_DOCK_TOP_VAR, `${Math.ceil((stageBottom - highestTop) * ratio)}px`);
  } else {
    stage.style.removeProperty(STAGE_DOCK_TOP_VAR);
  }
}

/**
 * Publish where the dock ends as CSS variables on the stage: the rendered input height, and how far
 * above the stage bottom the highest of the dialog, its name tag and the options reaches. The
 * toolbar is placed above that edge so it never covers the dialog or the choices. The variables
 * are removed while nothing is rendered, and the CSS falls back to its fixed sizes.
 */
export function useStageDockMetrics(stageRef: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === "undefined") {
      return undefined;
    }
    let frame = 0;
    const measure = () => {
      measureDock(stage);
      // Positions follow the variables set above one layout later; measure that settled layout too.
      if (typeof requestAnimationFrame === "function") {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => measureDock(stage));
      }
    };
    const resizeObserver = new ResizeObserver(measure);
    const observed = new Set<Element>();
    const attach = () => {
      const targets = [stage, ...stage.querySelectorAll([".input-layer", ...DOCK_TOP_SELECTORS].join(","))];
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
      measure();
    };
    const mutationObserver = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(attach);
    mutationObserver?.observe(stage, { childList: true, subtree: true });
    // Entrance animations move the dialog and the choices without resizing them.
    stage.addEventListener("animationend", measure);
    stage.addEventListener("transitionend", measure);
    attach();

    return () => {
      stage.removeEventListener("animationend", measure);
      stage.removeEventListener("transitionend", measure);
      if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
      mutationObserver?.disconnect();
      resizeObserver.disconnect();
      stage.style.removeProperty(STAGE_INPUT_HEIGHT_VAR);
      stage.style.removeProperty(STAGE_DOCK_TOP_VAR);
    };
  }, [stageRef]);
}
