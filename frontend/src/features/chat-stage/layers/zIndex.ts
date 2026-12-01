import type { BuiltinStageLayerId, PluginAllowedStageSlot, StageLayerRegion, StageLayerSlot } from "./types";

export const STAGE_SLOT_Z_BASE: Record<StageLayerSlot, number> = {
  backdrop: 100,
  cg: 200,
  underlay: 300,
  scene: 400,
  midground: 500,
  dialog: 600,
  controls: 700,
  hud: 800,
  chrome: 900,
  drawer: 1000,
  modal: 1100,
  floating: 1200,
};

export const PLUGIN_ALLOWED_STAGE_SLOTS: ReadonlySet<PluginAllowedStageSlot> = new Set<PluginAllowedStageSlot>([
  "backdrop",
  "cg",
  "underlay",
  "scene",
  "midground",
  "hud",
  "floating",
]);

export const PLUGIN_REPLACEABLE_LAYERS: ReadonlySet<BuiltinStageLayerId> = new Set<BuiltinStageLayerId>([
  "background",
  "cg",
  "ambient-back",
  "sprites",
  "ambient-front",
  "scrim",
  "reaction-bubble",
  "stats",
]);

export const EMBEDDED_PLUGIN_STAGE_SLOTS: ReadonlySet<StageLayerSlot> = new Set<StageLayerSlot>([
  "backdrop",
  "underlay",
  "scene",
  "midground",
]);

export function computeStageLayerZIndex(
  slot: StageLayerSlot,
  order = 50,
  source: "builtin" | "host" | "plugin" = "builtin",
): number {
  const numericOrder = typeof order === "number" && Number.isFinite(order) ? Math.round(order) : 50;
  const maxOrder = source === "plugin" && slot === "hud" ? 79 : 99;
  const clamped = Math.max(0, Math.min(numericOrder, maxOrder));
  return STAGE_SLOT_Z_BASE[slot] + clamped;
}

export function normalizeLayerRegion(
  raw?: StageLayerRegion | "full" | "safe" | null,
  fallback: StageLayerRegion = { kind: "full" },
): StageLayerRegion {
  if (!raw) {
    return fallback;
  }
  if (raw === "full" || raw === "safe") {
    return { kind: raw };
  }
  if (raw.kind === "full" || raw.kind === "safe") {
    return { kind: raw.kind };
  }
  if (raw.kind === "dock") {
    return {
      anchor: raw.anchor,
      ...(raw.height ? { height: raw.height } : {}),
      ...(raw.width ? { width: raw.width } : {}),
      kind: "dock",
    };
  }
  if (raw.kind === "rect") {
    return {
      height: raw.height,
      kind: "rect",
      left: raw.left,
      top: raw.top,
      width: raw.width,
    };
  }
  return fallback;
}
