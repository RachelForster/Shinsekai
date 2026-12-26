import {
  createEmptyToolbarDensityMetrics,
  type DensityRowMetrics,
  type DialogControlsDensity,
  type ToolbarDensityMetrics,
} from "./dialogControlsLayout";

const DENSITIES: readonly DialogControlsDensity[] = ["full", "tight", "compact"];
export const OBSTACLE_SELECTORS = ".dialog-layer__name, .dialog-layer__speaker-portrait, .top-stage-tools";
const OBSTACLE_CLEARANCE_LOCAL_PX = 8;

function surfaceHorizontalChrome(surface: HTMLElement): number {
  const style = window.getComputedStyle(surface);
  return (
    (Number.parseFloat(style.paddingLeft) || 0) +
    (Number.parseFloat(style.paddingRight) || 0) +
    (Number.parseFloat(style.borderLeftWidth) || 0) +
    (Number.parseFloat(style.borderRightWidth) || 0)
  );
}

interface ContainerCssWidthBudget {
  budget: number;
  container: HTMLElement | null;
  maxWidth: number;
  paddingLeft: number;
  paddingRight: number;
}

function readContainerCssWidthBudget(root: HTMLElement): ContainerCssWidthBudget {
  const container = root.closest<HTMLElement>(".dialog-toolbar-layer, .dialog-layer__toolbar") ?? root.parentElement;
  let paddingLeft = 0;
  let paddingRight = 0;
  let maxWidth = Number.NaN;
  if (container) {
    const style = window.getComputedStyle(container);
    paddingLeft = Number.parseFloat(style.paddingLeft) || 0;
    paddingRight = Number.parseFloat(style.paddingRight) || 0;
    maxWidth = Number.parseFloat(style.maxWidth);
    if (Number.isFinite(maxWidth) && maxWidth > 0) {
      return {
        budget: Math.max(0, maxWidth - paddingLeft - paddingRight),
        container,
        maxWidth,
        paddingLeft,
        paddingRight,
      };
    }
  }
  const paddingX = paddingLeft + paddingRight;
  const stage = root.closest<HTMLElement>(".chat-stage");
  if (stage && stage.clientWidth > 0) {
    const stageStyle = window.getComputedStyle(stage);
    const safeX =
      Number.parseFloat(stageStyle.getPropertyValue("--stage-safe-x")) || (stage.clientWidth <= 860 ? 12 : 24);
    const scale = Number.parseFloat(stageStyle.getPropertyValue("--chat-toolbar-runtime-scale")) || 1;
    const stageBudget = Math.max(0, (stage.clientWidth - 2 * safeX) / Math.max(0.5, scale) - paddingX);
    return { budget: stageBudget, container, maxWidth: Number.NaN, paddingLeft, paddingRight };
  }
  if (container && container.clientWidth > 0) {
    return {
      budget: Math.max(0, container.clientWidth - paddingX),
      container,
      maxWidth: Number.NaN,
      paddingLeft,
      paddingRight,
    };
  }
  return { budget: root.clientWidth, container, maxWidth: Number.NaN, paddingLeft, paddingRight };
}

/**
 * Determine horizontal alignment from density-independent layout tokens/placement so measuring
 * available width can never oscillate when `data-density` changes.
 */
function resolvePlacementAlignment(
  stageStyle: CSSStyleDeclaration,
  container: HTMLElement | null,
): { alignment: "start" | "center" | "end"; isCaptions: boolean; isDialogTop: boolean } {
  const isDialogTop = container?.getAttribute("data-placement") === "dialog-top";
  const isCaptions = stageStyle.getPropertyValue("--chat-toolbar-captions").trim() === "on";
  const captionAlign = stageStyle.getPropertyValue("--chat-toolbar-caption-align").trim();
  if (isCaptions) {
    return {
      alignment: captionAlign === "end" ? "end" : "center",
      isCaptions,
      isDialogTop,
    };
  }
  if (isDialogTop) {
    return { alignment: "end", isCaptions, isDialogTop };
  }
  return { alignment: "center", isCaptions, isDialogTop };
}

function resolveCollisionAwareBudget(
  root: HTMLElement,
  surface: HTMLElement,
  cssInfo: ContainerCssWidthBudget,
): number | null {
  const stage = root.closest<HTMLElement>(".chat-stage");
  if (!stage) {
    return null;
  }
  const rootRect = root.getBoundingClientRect();
  const surfaceRect = surface.getBoundingClientRect();
  const stageRect = stage.getBoundingClientRect();
  if (stage.offsetWidth <= 0 || stageRect.width <= 0 || rootRect.height <= 0 || surfaceRect.height <= 0) {
    return null;
  }

  const stageStyle = window.getComputedStyle(stage);
  const stagePxPerUnit = stageRect.width / stage.offsetWidth;
  const toolbarScale = Math.max(
    0.5,
    Number.parseFloat(stageStyle.getPropertyValue("--chat-toolbar-runtime-scale")) || 1,
  );
  const container = cssInfo.container;
  const containerRect = container?.getBoundingClientRect();
  const pxPerLocal =
    container && container.offsetWidth > 0 && containerRect && containerRect.width > 0
      ? containerRect.width / container.offsetWidth
      : stagePxPerUnit * toolbarScale;
  if (!(pxPerLocal > 0)) {
    return null;
  }

  const safeX =
    Number.parseFloat(stageStyle.getPropertyValue("--stage-safe-x")) || (stage.offsetWidth <= 860 ? 12 : 24);
  const stageSafeLeft = stageRect.left + safeX * stagePxPerUnit;
  const stageSafeRight = stageRect.right - safeX * stagePxPerUnit;

  const { alignment, isCaptions, isDialogTop } = resolvePlacementAlignment(stageStyle, container);
  const dialog = isDialogTop && !isCaptions ? stage.querySelector<HTMLElement>(".dialog-layer") : null;
  const dialogRect = dialog?.getBoundingClientRect();
  const hasDialogBounds = Boolean(dialogRect && dialogRect.width > 0 && dialogRect.height > 0);

  let corridorLeft = stageSafeLeft;
  let corridorRight = stageSafeRight;
  const centerX = (stageRect.left + stageRect.right) / 2;

  if (hasDialogBounds && dialogRect) {
    corridorLeft = Math.max(stageSafeLeft, dialogRect.left);
    corridorRight = Math.min(stageSafeRight, dialogRect.right - cssInfo.paddingRight * pxPerLocal);
  } else if (Number.isFinite(cssInfo.maxWidth) && cssInfo.maxWidth > 0) {
    const maxScreen = cssInfo.maxWidth * pxPerLocal;
    if (alignment === "center") {
      corridorLeft = Math.max(stageSafeLeft, centerX - maxScreen / 2);
      corridorRight = Math.min(stageSafeRight, centerX + maxScreen / 2);
    } else if (alignment === "end") {
      corridorRight = Math.min(stageSafeRight, stageSafeRight - cssInfo.paddingRight * pxPerLocal);
      corridorLeft = Math.max(stageSafeLeft, corridorRight - maxScreen);
    } else {
      corridorLeft = Math.max(stageSafeLeft, stageSafeLeft + cssInfo.paddingLeft * pxPerLocal);
      corridorRight = Math.min(stageSafeRight, corridorLeft + maxScreen);
    }
  }

  const clearance = OBSTACLE_CLEARANCE_LOCAL_PX * pxPerLocal;
  const bandTop = rootRect.top - 2;
  const bandBottom = rootRect.bottom + 2;

  for (const obstacle of stage.querySelectorAll<HTMLElement>(OBSTACLE_SELECTORS)) {
    if (obstacle.contains(root) || root.contains(obstacle) || obstacle.closest("[hidden]")) {
      continue;
    }
    const obsStyle = window.getComputedStyle(obstacle);
    if (obsStyle.display === "none" || obsStyle.visibility === "hidden") {
      continue;
    }
    const obsRect = obstacle.getBoundingClientRect();
    if (obsRect.width <= 0 || obsRect.height <= 0) {
      continue;
    }
    if (bandTop >= obsRect.bottom || bandBottom <= obsRect.top) {
      continue;
    }
    if (alignment === "end") {
      if (obsRect.right <= corridorRight) {
        corridorLeft = Math.max(corridorLeft, obsRect.right + clearance);
      }
    } else if (alignment === "start") {
      if (obsRect.left >= corridorLeft) {
        corridorRight = Math.min(corridorRight, obsRect.left - clearance);
      }
    } else {
      if (obsRect.right <= centerX) {
        corridorLeft = Math.max(corridorLeft, obsRect.right + clearance);
      } else if (obsRect.left >= centerX) {
        corridorRight = Math.min(corridorRight, obsRect.left - clearance);
      }
    }
  }

  if (alignment === "center") {
    const halfRoom = Math.max(0, Math.min(centerX - corridorLeft, corridorRight - centerX));
    return Math.floor((2 * halfRoom) / pxPerLocal);
  }
  return Math.floor(Math.max(0, (corridorRight - corridorLeft) / pxPerLocal));
}

export function resolveToolbarAvailableWidth(root: HTMLElement, surface?: HTMLElement | null): number {
  const cssInfo = readContainerCssWidthBudget(root);
  const collisionBudget = surface ? resolveCollisionAwareBudget(root, surface, cssInfo) : null;
  if (collisionBudget !== null) {
    if (cssInfo.budget > 0) {
      return Math.min(Math.floor(cssInfo.budget), collisionBudget);
    }
    return collisionBudget;
  }
  return Math.floor(cssInfo.budget);
}

export function readToolbarStyleSignature(root: HTMLElement): string {
  const stage = root.closest<HTMLElement>(".chat-stage");
  const stageStyle = stage ? window.getComputedStyle(stage) : null;
  const container = root.closest<HTMLElement>(".dialog-toolbar-layer, .dialog-layer__toolbar");
  return [
    stageStyle?.getPropertyValue("--chat-toolbar-captions").trim() ?? "",
    stageStyle?.getPropertyValue("--chat-toolbar-caption-size").trim() ?? "",
    stageStyle?.getPropertyValue("--chat-toolbar-caption-align").trim() ?? "",
    stageStyle?.getPropertyValue("--chat-dock-name-height").trim() ?? "",
    stageStyle?.getPropertyValue("--font-chat").trim() ?? "",
    stage?.dataset.desktopDock ?? "",
    stage?.dataset.stageTier ?? "",
    container?.getAttribute("data-placement") ?? "",
  ].join("|");
}

function measureDensityRow(surface: HTMLElement, rail: HTMLElement): DensityRowMetrics {
  const menuEl = rail.querySelector<HTMLElement>('[data-measure-menu="true"]');
  let menuWidth = 0;
  if (menuEl) {
    menuEl.style.display = "";
    menuWidth = Math.ceil(menuEl.offsetWidth);
    menuEl.style.display = "none";
  }

  const chrome = Math.ceil(surfaceHorizontalChrome(surface));
  const gap = Math.ceil(Number.parseFloat(window.getComputedStyle(rail).columnGap) || 0);
  const itemWidths: Record<string, number> = {};
  for (const button of rail.querySelectorAll<HTMLElement>("[data-control-id]")) {
    const id = button.dataset.controlId;
    if (id && button.offsetWidth > 0) {
      itemWidths[id] = Math.ceil(button.offsetWidth);
    }
  }

  let pluginInlineWidth = 0;
  let pluginInlineCount = 0;
  const pluginSlot = rail.querySelector<HTMLElement>('[data-plugin-slot="chat-dialog-actions"]');
  if (pluginSlot) {
    for (const button of pluginSlot.querySelectorAll<HTMLElement>("button")) {
      if (button.offsetWidth > 0) {
        pluginInlineWidth += Math.ceil(button.offsetWidth);
        pluginInlineCount += 1;
      }
    }
  }

  const rawScrollWidth = rail.scrollWidth;
  const totalWidth = rawScrollWidth > 0 ? Math.ceil(rawScrollWidth + chrome) : 0;

  if (menuEl) {
    menuEl.style.display = "";
  }

  return {
    chrome,
    gap,
    itemWidths,
    menuWidth,
    pluginInlineCount,
    pluginInlineWidth,
    totalWidth,
  };
}

export function measureAllDensities(root: HTMLElement, surface: HTMLElement, rail: HTMLElement): ToolbarDensityMetrics {
  const previousDensity = root.dataset.density;
  root.dataset.measuring = "true";
  const measured = createEmptyToolbarDensityMetrics();
  for (const density of DENSITIES) {
    root.dataset.density = density;
    measured[density] = measureDensityRow(surface, rail);
  }
  delete root.dataset.measuring;
  if (previousDensity) {
    root.dataset.density = previousDensity;
  }
  return measured;
}
