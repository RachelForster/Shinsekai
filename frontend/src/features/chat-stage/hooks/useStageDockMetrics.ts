import { type RefObject, useLayoutEffect } from "react";

export const STAGE_INPUT_HEIGHT_VAR = "--chat-stage-input-actual-height";
export const STAGE_DOCK_TOP_VAR = "--chat-dock-top-offset";
/** Top edge of the dialog body or the choices, without the name tag: a dialog-top toolbar rests on it. */
export const STAGE_DOCK_BODY_TOP_VAR = "--chat-dock-body-top-offset";
/** How far the name tag reaches in from the dock's left edge; the toolbar keeps to the right of it. */
export const STAGE_DOCK_NAME_REACH_VAR = "--chat-dock-name-reach";
/** Height of the name tag: a dialog-top toolbar is a tab of the same height, never a taller one. */
export const STAGE_DOCK_NAME_HEIGHT_VAR = "--chat-dock-name-height";

/** Height of the dialog itself: its decoration continues over the input bar as one picture. */
export const STAGE_DOCK_BODY_HEIGHT_VAR = "--chat-dock-body-height";
/** What the shared decoration canvas adds below the dialog / above the input bar, in that part's own pixels. */
export const STAGE_DOCK_CANVAS_BELOW_DIALOG_VAR = "--chat-dock-canvas-below-dialog";
export const STAGE_DOCK_CANVAS_ABOVE_INPUT_VAR = "--chat-dock-canvas-above-input";
/** The canvas is as wide as the dialog; where its left edge and width fall in the input bar's own pixels. */
export const STAGE_DOCK_CANVAS_INPUT_LEFT_VAR = "--chat-dock-canvas-input-left";
export const STAGE_DOCK_CANVAS_INPUT_WIDTH_VAR = "--chat-dock-canvas-input-width";

const DOCK_BODY_SELECTOR = ".dialog-layer, .options-layer";

/** Elements stacked above the input whose highest edge the toolbar has to clear (plugin pills included). */
const DOCK_TOP_SELECTORS = [
  ".dialog-stack",
  ".dialog-layer__name",
  ".options-layer",
  '.dialog-layer .plugin-slot[data-plugin-slot="chat-output"]',
];

/** The dock stands on the replay bar or the phone's drawer: it moves, without resizing, when they come and go. */
const DOCK_BASE_SELECTOR = ".chat-replay-player, .phone-stage-drawer";

/** Rectangles are in screen pixels; a stage shown scaled down (the theme preview) lays out in its own. */
export function stageLayoutRatio(stage: HTMLElement, stageRect: DOMRect): number {
  return stageRect.width > 0 && stage.offsetWidth > 0 ? stage.offsetWidth / stageRect.width : 1;
}

/** Write only on change: the stage's style attribute is observed, and an unchanged write would loop. */
function setStageVar(stage: HTMLElement, name: string, value: string | null) {
  if (value === null) {
    if (stage.style.getPropertyValue(name) !== "") {
      stage.style.removeProperty(name);
    }
  } else if (stage.style.getPropertyValue(name) !== value) {
    stage.style.setProperty(name, value);
  }
}

function measureDock(stage: HTMLElement) {
  const stageRect = stage.getBoundingClientRect();
  const ratio = stageLayoutRatio(stage, stageRect);
  const input = stage.querySelector(".input-layer");
  setStageVar(
    stage,
    STAGE_INPUT_HEIGHT_VAR,
    input ? `${Math.ceil(input.getBoundingClientRect().height * ratio)}px` : null,
  );
  const stageBottom = stageRect.bottom;
  let highestTop = Number.POSITIVE_INFINITY;
  for (const element of stage.querySelectorAll(DOCK_TOP_SELECTORS.join(","))) {
    const rect = element.getBoundingClientRect();
    if (rect.height > 0) {
      highestTop = Math.min(highestTop, rect.top);
    }
  }
  setStageVar(
    stage,
    STAGE_DOCK_TOP_VAR,
    Number.isFinite(highestTop) ? `${Math.ceil((stageBottom - highestTop) * ratio)}px` : null,
  );
  let bodyTop = Number.POSITIVE_INFINITY;
  let bodyLeft = Number.POSITIVE_INFINITY;
  for (const element of stage.querySelectorAll(DOCK_BODY_SELECTOR)) {
    const rect = element.getBoundingClientRect();
    if (rect.height > 0) {
      bodyTop = Math.min(bodyTop, rect.top);
      bodyLeft = Math.min(bodyLeft, rect.left);
    }
  }
  setStageVar(
    stage,
    STAGE_DOCK_BODY_TOP_VAR,
    Number.isFinite(bodyTop) ? `${Math.floor((stageBottom - bodyTop) * ratio)}px` : null,
  );
  const dialogRect = stage.querySelector(".dialog-layer")?.getBoundingClientRect();
  setStageVar(
    stage,
    STAGE_DOCK_BODY_HEIGHT_VAR,
    dialogRect && dialogRect.height > 0 ? `${Math.round(dialogRect.height * ratio)}px` : null,
  );
  // The dialog and the input bar are each scaled by their own transform, so the other part's height is
  // converted into the pixels of the part that draws it. They overlap by the 1px that hides the seam.
  const dialog = stage.querySelector<HTMLElement>(".dialog-layer");
  const inputElement = stage.querySelector<HTMLElement>(".input-layer");
  const inputRect = inputElement?.getBoundingClientRect();
  const dialogScale = dialog && dialogRect && dialog.offsetHeight > 0 ? dialogRect.height / dialog.offsetHeight : 0;
  const inputScale =
    inputElement && inputRect && inputElement.offsetHeight > 0 ? inputRect.height / inputElement.offsetHeight : 0;
  const canvasReady = Boolean(dialogRect && inputRect && dialogScale > 0 && inputScale > 0);
  setStageVar(
    stage,
    STAGE_DOCK_CANVAS_BELOW_DIALOG_VAR,
    canvasReady && dialogRect && inputRect
      ? `${Math.max(0, (inputRect.bottom - dialogRect.bottom) / dialogScale).toFixed(2)}px`
      : null,
  );
  setStageVar(
    stage,
    STAGE_DOCK_CANVAS_ABOVE_INPUT_VAR,
    canvasReady && dialogRect && inputRect
      ? `${Math.max(0, (inputRect.top - dialogRect.top) / inputScale).toFixed(2)}px`
      : null,
  );
  setStageVar(
    stage,
    STAGE_DOCK_CANVAS_INPUT_LEFT_VAR,
    canvasReady && dialogRect && inputRect ? `${((dialogRect.left - inputRect.left) / inputScale).toFixed(2)}px` : null,
  );
  setStageVar(
    stage,
    STAGE_DOCK_CANVAS_INPUT_WIDTH_VAR,
    canvasReady && dialogRect ? `${(dialogRect.width / inputScale).toFixed(2)}px` : null,
  );
  const nameRect = stage.querySelector(".dialog-layer__name")?.getBoundingClientRect();
  setStageVar(
    stage,
    STAGE_DOCK_NAME_REACH_VAR,
    nameRect && nameRect.height > 0 && Number.isFinite(bodyLeft)
      ? `${Math.max(0, Math.ceil((nameRect.right - bodyLeft) * ratio))}px`
      : null,
  );
  setStageVar(
    stage,
    STAGE_DOCK_NAME_HEIGHT_VAR,
    nameRect && nameRect.height > 0 ? `${Math.round(nameRect.height * ratio)}px` : null,
  );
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
      const targets = [
        stage,
        ...stage.querySelectorAll([".input-layer", DOCK_BASE_SELECTOR, ...DOCK_TOP_SELECTORS].join(",")),
      ];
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
    // A theme or scale change moves the dialog and the choices without resizing them.
    const styleObserver = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(measure);
    styleObserver?.observe(stage, { attributeFilter: ["style"], attributes: true });
    // Entrance animations move the dialog and the choices without resizing them.
    stage.addEventListener("animationend", measure);
    stage.addEventListener("transitionend", measure);
    attach();

    return () => {
      stage.removeEventListener("animationend", measure);
      stage.removeEventListener("transitionend", measure);
      if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
      mutationObserver?.disconnect();
      styleObserver?.disconnect();
      resizeObserver.disconnect();
      stage.style.removeProperty(STAGE_INPUT_HEIGHT_VAR);
      stage.style.removeProperty(STAGE_DOCK_TOP_VAR);
      stage.style.removeProperty(STAGE_DOCK_BODY_TOP_VAR);
      stage.style.removeProperty(STAGE_DOCK_NAME_REACH_VAR);
      stage.style.removeProperty(STAGE_DOCK_NAME_HEIGHT_VAR);
      stage.style.removeProperty(STAGE_DOCK_CANVAS_BELOW_DIALOG_VAR);
      stage.style.removeProperty(STAGE_DOCK_CANVAS_ABOVE_INPUT_VAR);
      stage.style.removeProperty(STAGE_DOCK_CANVAS_INPUT_LEFT_VAR);
      stage.style.removeProperty(STAGE_DOCK_CANVAS_INPUT_WIDTH_VAR);
    };
  }, [stageRef]);
}
