import { describe, expect, it } from "vitest";

import {
  pickFittingControlsByPriority,
  resolveDesktopToolbarLayout,
  type DensityRowMetrics,
  type PriorityControlItem,
  type ToolbarDensityMetrics,
} from "../../../features/chat-stage/hooks/dialogControlsLayout";

const CONTROLS: readonly PriorityControlItem[] = [
  { id: "lock", priority: 100 },
  { id: "history", priority: 95 },
  { id: "auto", priority: 90 },
  { id: "outfit", priority: 85 },
  { id: "reroll", priority: 80 },
  { id: "screen-share", priority: 55 },
  { id: "video-call", priority: 45 },
  { id: "chat-settings", priority: 75 },
  { id: "config", priority: 70 },
  { id: "close", priority: 30 },
];

function makeRow(itemWidth: number, options: Partial<DensityRowMetrics> = {}): DensityRowMetrics {
  const gap = options.gap ?? 4;
  const chrome = options.chrome ?? 12;
  const itemWidths = Object.fromEntries(CONTROLS.map((item) => [item.id, itemWidth]));
  const totalWidth =
    options.totalWidth ??
    chrome + CONTROLS.length * itemWidth + Math.max(0, CONTROLS.length - 1) * gap + (options.pluginInlineWidth ?? 0);
  return {
    chrome,
    gap,
    itemWidths,
    menuWidth: options.menuWidth ?? itemWidth,
    pluginInlineCount: options.pluginInlineCount ?? 0,
    pluginInlineWidth: options.pluginInlineWidth ?? 0,
    totalWidth,
  };
}

function makeMetrics(): ToolbarDensityMetrics {
  return {
    compact: makeRow(28, { chrome: 10, gap: 2, menuWidth: 28 }),
    full: makeRow(70, { chrome: 12, gap: 4, menuWidth: 64 }),
    tight: makeRow(58, { chrome: 10, gap: 2, menuWidth: 54 }),
  };
}

describe("dialogControlsLayout", () => {
  it("keeps all controls expanded in full density when wide space is available", () => {
    const plan = resolveDesktopToolbarLayout({
      availableWidth: 900,
      items: CONTROLS,
      metrics: makeMetrics(),
    });

    expect(plan.density).toBe("full");
    expect(plan.overflowing).toBe(false);
    expect(plan.inlineIds).toEqual(CONTROLS.map((item) => item.id));
    expect(plan.overflowIds).toEqual([]);
  });

  it("uses tight density without folding when all labeled controls fit tightly", () => {
    // full = 12 + 700 + 36 = 748; tight = 10 + 580 + 18 = 608
    const plan = resolveDesktopToolbarLayout({
      availableWidth: 650,
      items: CONTROLS,
      metrics: makeMetrics(),
    });

    expect(plan.density).toBe("tight");
    expect(plan.overflowing).toBe(false);
    expect(plan.inlineIds).toEqual(CONTROLS.map((item) => item.id));
    expect(plan.overflowIds).toEqual([]);
  });

  it("progressively folds only lowest-priority controls into More while preserving display order", () => {
    // tight chrome=10, menu=54, each item+gap = 60.
    // With 544px available: budget = 544 - 10 - 54 = 480 => exactly 8 highest-priority controls fit!
    // Lowest 2 priorities are close (30) and video-call (45).
    const plan8 = resolveDesktopToolbarLayout({
      availableWidth: 544,
      items: CONTROLS,
      metrics: makeMetrics(),
    });
    expect(plan8.density).toBe("tight");
    expect(plan8.overflowing).toBe(true);
    expect(plan8.overflowIds).toEqual(["video-call", "close"]);
    // Inline items stay in their natural toolbar display order (screen-share stays before chat-settings/config).
    expect(plan8.inlineIds).toEqual([
      "lock",
      "history",
      "auto",
      "outfit",
      "reroll",
      "screen-share",
      "chat-settings",
      "config",
    ]);

    // With 484px available: budget = 420 => 7 highest-priority controls fit; screen-share (55) folds next!
    const plan7 = resolveDesktopToolbarLayout({
      availableWidth: 484,
      items: CONTROLS,
      metrics: makeMetrics(),
    });
    expect(plan7.density).toBe("tight");
    expect(plan7.overflowing).toBe(true);
    expect(plan7.overflowIds).toEqual(["screen-share", "video-call", "close"]);
    expect(plan7.inlineIds).toEqual(["lock", "history", "auto", "outfit", "reroll", "chat-settings", "config"]);

    // With 424px available: budget = 360 => 6 highest-priority controls fit; config (70) folds next!
    const plan6 = resolveDesktopToolbarLayout({
      availableWidth: 424,
      items: CONTROLS,
      metrics: makeMetrics(),
    });
    expect(plan6.density).toBe("tight");
    expect(plan6.overflowIds).toEqual(["screen-share", "video-call", "config", "close"]);
    expect(plan6.inlineIds).toEqual(["lock", "history", "auto", "outfit", "reroll", "chat-settings"]);
  });

  it("never lets a narrower low-priority control bypass an evicted higher-priority control", () => {
    const items: PriorityControlItem[] = [
      { id: "high", priority: 100 },
      { id: "medium-wide", priority: 80 },
      { id: "low-narrow", priority: 20 },
    ];
    const row: DensityRowMetrics = {
      chrome: 10,
      gap: 4,
      itemWidths: { high: 60, "low-narrow": 24, "medium-wide": 120 },
      menuWidth: 40,
      pluginInlineCount: 0,
      pluginInlineWidth: 0,
      totalWidth: 222,
    };
    // budget = 160 - 10 - 40 = 110; high takes 64 (46 left); medium-wide needs 124 (does not fit).
    // Even though low-narrow (28) would fit in 46, strict priority keeps it in More.
    const result = pickFittingControlsByPriority(items, row, 160, false);
    expect(result.inlineIds).toEqual(["high"]);
    expect(result.overflowIds).toEqual(["medium-wide", "low-narrow"]);
  });

  it("switches to compact icon-only priority folding when space cannot fit enough labeled buttons", () => {
    // tight with 210px: budget = 210 - 10 - 54 = 146 => only 2 labeled items fit (< MIN_LABELED_INLINE_CONTROLS=3).
    // compact: chrome=10, menu=28, each item+gap=30 => budget = 172 => 5 highest-priority icons fit!
    const plan = resolveDesktopToolbarLayout({
      availableWidth: 210,
      items: CONTROLS,
      metrics: makeMetrics(),
    });

    expect(plan.density).toBe("compact");
    expect(plan.overflowing).toBe(true);
    expect(plan.inlineIds).toEqual(["lock", "history", "auto", "outfit", "reroll"]);
    expect(plan.overflowIds).toEqual(["screen-share", "video-call", "chat-settings", "config", "close"]);

    // Ultra-narrow (42px): 0 inline icons, only the More icon remains so nothing clips or overlaps.
    const tinyPlan = resolveDesktopToolbarLayout({
      availableWidth: 42,
      items: CONTROLS,
      metrics: makeMetrics(),
    });
    expect(tinyPlan.density).toBe("compact");
    expect(tinyPlan.overflowing).toBe(true);
    expect(tinyPlan.inlineIds).toEqual([]);
    expect(tinyPlan.overflowIds).toEqual(CONTROLS.map((item) => item.id));
  });

  it("folds plugins into the unified More menu before evicting builtins when space tightens", () => {
    const metrics: ToolbarDensityMetrics = {
      compact: makeRow(28, { chrome: 10, gap: 2, menuWidth: 28, pluginInlineCount: 2, pluginInlineWidth: 60 }),
      full: makeRow(70, { chrome: 12, gap: 4, menuWidth: 64, pluginInlineCount: 2, pluginInlineWidth: 160 }),
      tight: makeRow(58, { chrome: 10, gap: 2, menuWidth: 54, pluginInlineCount: 2, pluginInlineWidth: 130 }),
    };
    // tight with plugins = 10 + 580 + 130 + 22 = 742; tight without plugins + menu = 10 + 54 + 10*60 = 664.
    const plan = resolveDesktopToolbarLayout({
      availableWidth: 680,
      hasPlugins: true,
      items: CONTROLS,
      metrics,
    });

    expect(plan.density).toBe("tight");
    expect(plan.overflowing).toBe(true);
    expect(plan.foldPlugins).toBe(true);
    expect(plan.inlineIds).toEqual(CONTROLS.map((item) => item.id));
    expect(plan.overflowIds).toEqual([]);
  });
});
