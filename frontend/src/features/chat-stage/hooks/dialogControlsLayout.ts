export type DialogControlsDensity = "full" | "tight" | "compact";

export interface PriorityControlItem {
  id: string;
  /** Higher value = higher priority (stays inline longer; lower priority folds into "More" first). */
  priority: number;
}

export interface DensityRowMetrics {
  /** Surface horizontal padding + border (px). */
  chrome: number;
  /** Horizontal gap between adjacent controls in the rail (px). */
  gap: number;
  /** Measured natural width (px) for each control button keyed by id. */
  itemWidths: Readonly<Record<string, number>>;
  /** Measured natural width (px) of the "More" menu button. */
  menuWidth: number;
  /** Number of inline plugin buttons measured alongside builtins. */
  pluginInlineCount: number;
  /** Sum of measured widths (px) of inline plugin buttons. */
  pluginInlineWidth: number;
  /** Measured total width of the full rail (all builtins + inline plugins) including surface chrome (px). */
  totalWidth: number;
}

export type ToolbarDensityMetrics = Record<DialogControlsDensity, DensityRowMetrics>;

export interface DesktopToolbarLayoutPlan {
  compactPluginCollapse: boolean;
  density: DialogControlsDensity;
  foldPlugins: boolean;
  inlineIds: string[];
  overflowIds: string[];
  overflowing: boolean;
}

export const COMPACT_PLUGIN_COLLAPSE_WIDTH = 560;
/** Minimum high-priority controls kept with visible labels before switching to compact icon-only density. */
export const MIN_LABELED_INLINE_CONTROLS = 3;

export function createEmptyDensityRowMetrics(): DensityRowMetrics {
  return {
    chrome: 0,
    gap: 0,
    itemWidths: {},
    menuWidth: 0,
    pluginInlineCount: 0,
    pluginInlineWidth: 0,
    totalWidth: 0,
  };
}

export function createEmptyToolbarDensityMetrics(): ToolbarDensityMetrics {
  return {
    compact: createEmptyDensityRowMetrics(),
    full: createEmptyDensityRowMetrics(),
    tight: createEmptyDensityRowMetrics(),
  };
}

function resolveFallbackItemWidth(items: readonly PriorityControlItem[], row: DensityRowMetrics): number {
  const measured = items.map((item) => row.itemWidths[item.id] ?? 0).filter((width) => width > 0);
  if (measured.length > 0) {
    return Math.ceil(measured.reduce((sum, width) => sum + width, 0) / measured.length);
  }
  if (row.totalWidth > 0 && items.length > 0) {
    const content = Math.max(0, row.totalWidth - row.chrome - row.gap * Math.max(0, items.length - 1));
    return Math.ceil(content / items.length);
  }
  return 0;
}

function resolveItemWidth(id: string, row: DensityRowMetrics, fallbackWidth: number): number {
  const measured = row.itemWidths[id];
  return typeof measured === "number" && measured > 0 ? measured : fallbackWidth;
}

function resolveFullSetWidth(items: readonly PriorityControlItem[], row: DensityRowMetrics): number {
  const hasAllItems = items.length > 0 && items.every((item) => (row.itemWidths[item.id] ?? 0) > 0);
  let summedWidth = 0;
  if (hasAllItems) {
    const builtinsSum = items.reduce((sum, item) => sum + (row.itemWidths[item.id] ?? 0), 0);
    const totalCount = items.length + row.pluginInlineCount;
    summedWidth = Math.ceil(row.chrome + builtinsSum + row.pluginInlineWidth + row.gap * Math.max(0, totalCount - 1));
  }
  if (row.totalWidth > 0) {
    return Math.max(summedWidth, row.totalWidth);
  }
  return summedWidth;
}

function hasUsableMetrics(items: readonly PriorityControlItem[], row: DensityRowMetrics): boolean {
  if (row.totalWidth > 0) {
    return true;
  }
  return items.some((item) => (row.itemWidths[item.id] ?? 0) > 0);
}

/**
 * Keep the highest-priority prefix of controls that fits in `availableWidth` without squeezing
 * neighboring elements, preserving the original display order for both inline and overflow lists.
 */
export function pickFittingControlsByPriority(
  items: readonly PriorityControlItem[],
  row: DensityRowMetrics,
  availableWidth: number,
  hasPlugins = false,
): {
  foldPlugins: boolean;
  inlineIds: string[];
  overflowIds: string[];
  overflowing: boolean;
} {
  const allIds = items.map((item) => item.id);
  const fullSetWidth = resolveFullSetWidth(items, row);
  if (fullSetWidth <= 0 || availableWidth <= 0 || fullSetWidth <= availableWidth) {
    return {
      foldPlugins: false,
      inlineIds: allIds,
      overflowIds: [],
      overflowing: false,
    };
  }

  if (items.length === 0) {
    return {
      foldPlugins: hasPlugins,
      inlineIds: [],
      overflowIds: [],
      overflowing: true,
    };
  }

  const fallbackWidth = resolveFallbackItemWidth(items, row);
  const menuWidth = row.menuWidth > 0 ? row.menuWidth : fallbackWidth;
  const budget = Math.max(0, availableWidth - row.chrome - menuWidth);

  const byPriority = items
    .map((item, displayIndex) => ({ displayIndex, id: item.id, priority: item.priority }))
    .sort((left, right) => right.priority - left.priority || left.displayIndex - right.displayIndex);

  const kept = new Set<string>();
  let used = 0;
  for (const item of byPriority) {
    const itemWidth = resolveItemWidth(item.id, row, fallbackWidth);
    if (itemWidth <= 0) {
      break;
    }
    // Every inline control sits alongside the "More" button, so each one adds its own width + one gap.
    const nextUsed = used + itemWidth + row.gap;
    if (nextUsed > budget) {
      break;
    }
    used = nextUsed;
    kept.add(item.id);
  }

  const inlineIds = items.filter((item) => kept.has(item.id)).map((item) => item.id);
  const overflowIds = items.filter((item) => !kept.has(item.id)).map((item) => item.id);
  const foldPlugins = hasPlugins;
  return {
    foldPlugins,
    inlineIds,
    overflowIds,
    overflowing: overflowIds.length > 0 || foldPlugins,
  };
}

/**
 * Choose the cleanest desktop toolbar density and priority-based overflow partition for the current
 * available width:
 * 1. Fit all controls in "full" density (full labels, no folding).
 * 2. Fit all controls in "tight" density (compact padding, full labels, no folding).
 * 3. Progressively fold lowest-priority controls into "More" while keeping readable "tight" labels,
 *    as long as at least `minLabeledInline` high-priority controls (or all builtins when only plugins
 *    overflow) fit inline.
 * 4. For very narrow space, switch to icon-only "compact" density and still fit as many highest-priority
 *    icons as possible without squeezing or clipping.
 */
export function resolveDesktopToolbarLayout({
  availableWidth,
  hasPlugins = false,
  items,
  metrics,
  minLabeledInline = MIN_LABELED_INLINE_CONTROLS,
}: {
  availableWidth: number;
  hasPlugins?: boolean;
  items: readonly PriorityControlItem[];
  metrics: ToolbarDensityMetrics;
  minLabeledInline?: number;
}): DesktopToolbarLayoutPlan {
  const allIds = items.map((item) => item.id);
  const compactPluginCollapse = availableWidth > 0 && availableWidth <= COMPACT_PLUGIN_COLLAPSE_WIDTH;

  if (availableWidth <= 0 || !hasUsableMetrics(items, metrics.full)) {
    return {
      compactPluginCollapse,
      density: "full",
      foldPlugins: false,
      inlineIds: allIds,
      overflowIds: [],
      overflowing: false,
    };
  }

  const fullWidth = resolveFullSetWidth(items, metrics.full);
  if (fullWidth > 0 && fullWidth <= availableWidth) {
    return {
      compactPluginCollapse,
      density: "full",
      foldPlugins: false,
      inlineIds: allIds,
      overflowIds: [],
      overflowing: false,
    };
  }

  const tightWidth = resolveFullSetWidth(items, metrics.tight);
  if (tightWidth > 0 && tightWidth <= availableWidth) {
    return {
      compactPluginCollapse,
      density: "tight",
      foldPlugins: false,
      inlineIds: allIds,
      overflowIds: [],
      overflowing: false,
    };
  }

  const minLabeled = Math.min(Math.max(1, minLabeledInline), items.length);
  if (items.length > 1 && hasUsableMetrics(items, metrics.tight)) {
    const tightPlan = pickFittingControlsByPriority(items, metrics.tight, availableWidth, hasPlugins);
    if (tightPlan.inlineIds.length >= minLabeled) {
      return {
        compactPluginCollapse,
        density: "tight",
        ...tightPlan,
      };
    }
  }

  if (hasUsableMetrics(items, metrics.compact)) {
    const compactPlan = pickFittingControlsByPriority(items, metrics.compact, availableWidth, hasPlugins);
    return {
      compactPluginCollapse,
      density: "compact",
      ...compactPlan,
    };
  }

  const fallbackPlan = pickFittingControlsByPriority(items, metrics.tight, availableWidth, hasPlugins);
  return {
    compactPluginCollapse,
    density: "compact",
    ...fallbackPlan,
  };
}
