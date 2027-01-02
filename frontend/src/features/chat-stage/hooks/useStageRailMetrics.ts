import { type RefObject, useLayoutEffect } from "react";

import { stageLayoutRatio } from "./useStageDockMetrics";

export const STAGE_TOKEN_TOP_VAR = "--stage-token-layer-top";
export const STAGE_STATUS_RAIL_TOP_VAR = "--stage-status-rail-top";

const RAIL_GAP_PX = 8;
/** Widest a status pill gets (see status-overlays.css), plus the stage's side inset. */
const RAIL_MAX_WIDTH_PX = 320;
const RAIL_WIDTH_RATIO = 0.38;
const RAIL_SIDE_INSET_PX = 40;
/** A hidden top-tools pill is parked this far up; its resting place is what the rail has to clear. */
const TOP_TOOLS_HIDDEN_SHIFT_PX = 8;

const TOP_TOOLS_SELECTOR = ".top-stage-tools";
const TOKEN_SELECTOR = ".token-usage-layer";
const STAT_SELECTOR = ".stat-layer";

function visibleRect(element: Element | null): DOMRect | null {
  const rect = element?.getBoundingClientRect();
  return rect && rect.height > 0 && rect.width > 0 ? rect : null;
}

function overlapsHorizontally(rect: DOMRect, left: number, right: number): boolean {
  return rect.left < right && rect.right > left;
}

/** Writes only real changes, so the stage style observer below settles instead of looping. */
function publish(stage: HTMLElement, name: string, value: string) {
  if (stage.style.getPropertyValue(name) !== value) {
    stage.style.setProperty(name, value);
  }
}

function clearRail(stage: HTMLElement) {
  stage.style.removeProperty(STAGE_TOKEN_TOP_VAR);
  stage.style.removeProperty(STAGE_STATUS_RAIL_TOP_VAR);
}

function measureRail(stage: HTMLElement) {
  if (stage.dataset.miniAvatar === "true" || stage.dataset.mobileStage === "true") {
    clearRail(stage);
    return;
  }
  const stageRect = stage.getBoundingClientRect();
  const ratio = stageLayoutRatio(stage, stageRect);
  const gap = RAIL_GAP_PX / ratio;
  const topTools = stage.querySelector<HTMLElement>(TOP_TOOLS_SELECTOR);
  const topToolsRect = visibleRect(topTools);
  if (!topToolsRect) {
    clearRail(stage);
    return;
  }
  const parked = topTools?.dataset.autoHide === "true" && topTools.dataset.visible === "false";
  const topToolsBottom = topToolsRect.bottom - stageRect.top + (parked ? TOP_TOOLS_HIDDEN_SHIFT_PX : 0);
  const statRect = visibleRect(stage.querySelector(STAT_SELECTOR));
  const statBottom = statRect ? statRect.bottom - stageRect.top : 0;

  // The token panel sits under the top tools, and under the stats too where the two share a column.
  let tokenTop = topToolsBottom + gap;
  const token = stage.querySelector(TOKEN_SELECTOR);
  let tokenRect = visibleRect(token);
  if (tokenRect && statRect && overlapsHorizontally(statRect, tokenRect.left, tokenRect.right)) {
    tokenTop = Math.max(tokenTop, statBottom + gap);
  }
  publish(stage, STAGE_TOKEN_TOP_VAR, `${Math.ceil(tokenTop * ratio)}px`);
  // Reading the rectangle again makes the browser lay the panel out at its new top.
  tokenRect = visibleRect(token);

  let railTop = topToolsBottom + gap;
  if (tokenRect) {
    railTop = Math.max(railTop, tokenRect.bottom - stageRect.top + gap);
  }
  const railLeft =
    stageRect.right - Math.min(RAIL_MAX_WIDTH_PX, stageRect.width * RAIL_WIDTH_RATIO) - RAIL_SIDE_INSET_PX;
  if (statRect && overlapsHorizontally(statRect, railLeft, stageRect.right)) {
    railTop = Math.max(railTop, statBottom + gap);
  }
  publish(stage, STAGE_STATUS_RAIL_TOP_VAR, `${Math.ceil(railTop * ratio)}px`);
}

/**
 * Publish where the right-hand column under the top tools starts, as CSS variables on the stage:
 * the top of the token panel and the top of the status-pill rail. They are measured from what is
 * actually rendered (the top tools, the token panel and the stats where they share the column), so
 * the pills never cover those however the window or the UI scale changes. The variables are removed
 * while the top tools are not rendered, and the CSS falls back to its fixed offsets.
 */
export function useStageRailMetrics(stageRef: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === "undefined") {
      return undefined;
    }
    const selector = [TOP_TOOLS_SELECTOR, TOKEN_SELECTOR, STAT_SELECTOR].join(",");
    const measure = () => measureRail(stage);
    const resizeObserver = new ResizeObserver(measure);
    const observed = new Set<Element>();
    const attach = () => {
      const targets = [stage, ...stage.querySelectorAll(selector)];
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
    // The UI scale and the theme arrive as inline variables on the stage and move things without resizing them.
    const styleObserver = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(measure);
    styleObserver?.observe(stage, { attributeFilter: ["style"], attributes: true });
    // Entrance animations move the panels without resizing them.
    stage.addEventListener("animationend", measure);
    attach();

    return () => {
      stage.removeEventListener("animationend", measure);
      mutationObserver?.disconnect();
      styleObserver?.disconnect();
      resizeObserver.disconnect();
      clearRail(stage);
    };
  }, [stageRef]);
}
