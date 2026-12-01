import type {
  BuiltinStageLayerId,
  PluginAllowedStageSlot,
  ResolvedStageLayer,
  StageLayerDefinition,
  StageLayerResolutionResult,
  StageLayerResolveContext,
} from "./types";
import {
  computeStageLayerZIndex,
  EMBEDDED_PLUGIN_STAGE_SLOTS,
  normalizeLayerRegion,
  PLUGIN_ALLOWED_STAGE_SLOTS,
  PLUGIN_REPLACEABLE_LAYERS,
} from "./zIndex";

function isModeAllowed(def: StageLayerDefinition, ctx: StageLayerResolveContext): boolean {
  if (def.source === "builtin") {
    if (ctx.miniAvatarActive && def.modes?.miniAvatar === false) return false;
    if (ctx.cgActive && def.modes?.cg === false) return false;
    if (ctx.replayActive && def.modes?.replay === false) return false;
    return true;
  }
  const allowMiniAvatar = def.modes?.miniAvatar ?? false;
  const allowCg = def.modes?.cg ?? def.slot === "floating";
  const allowReplay = def.modes?.replay ?? false;
  if (ctx.miniAvatarActive && !allowMiniAvatar) return false;
  if (ctx.cgActive && !allowCg) return false;
  if (ctx.replayActive && !allowReplay) return false;
  return true;
}

export function resolveStageLayers(
  definitions: readonly StageLayerDefinition[],
  ctx: StageLayerResolveContext,
): StageLayerResolutionResult {
  const seenIds = new Set<string>();
  const candidates: Array<{
    def: StageLayerDefinition;
    failed: boolean;
    index: number;
    ownVisible: boolean;
    zIndex: number;
  }> = [];
  const suppressedBuiltins = new Set<BuiltinStageLayerId>();

  definitions.forEach((def, index) => {
    if (!def.id || seenIds.has(def.id)) {
      return;
    }
    if (def.source === "plugin" && !PLUGIN_ALLOWED_STAGE_SLOTS.has(def.slot as PluginAllowedStageSlot)) {
      return;
    }
    seenIds.add(def.id);

    const failed = Boolean(ctx.failedLayerIds?.has(def.id));
    const userHidden = Boolean(ctx.hiddenLayerIds?.has(def.id));
    const modeAllowed = isModeAllowed(def, ctx);
    const predicateVisible = def.visible ? def.visible(ctx) : true;
    const ownVisible = !failed && !userHidden && modeAllowed && predicateVisible;
    const zIndex = computeStageLayerZIndex(def.slot, def.order, def.source);

    if (def.source !== "builtin" && ownVisible && def.replaces?.length) {
      for (const target of def.replaces) {
        if (def.source === "host" || PLUGIN_REPLACEABLE_LAYERS.has(target)) {
          suppressedBuiltins.add(target);
        }
      }
    }

    candidates.push({ def, failed, index, ownVisible, zIndex });
  });

  const resolvedWithOrder: Array<{ layer: ResolvedStageLayer; orderIndex: number }> = [];
  let modalBlocking = false;
  let opaqueFullSurface = false;
  let embeddedPluginStage = false;

  for (const item of candidates) {
    const { def, failed, index, ownVisible, zIndex } = item;
    const suppressed = Boolean(def.source === "builtin" && def.builtinId && suppressedBuiltins.has(def.builtinId));
    const visible = suppressed ? false : ownVisible;
    const keepMounted = Boolean(def.keepMountedWhenHidden && !failed);
    if (!visible && !keepMounted) {
      continue;
    }

    const region = normalizeLayerRegion(def.region);
    const hidden = !visible;
    if (!hidden && def.source !== "builtin") {
      if (def.slot === "floating" || def.slot === "drawer" || def.slot === "modal" || def.blocksStageShortcuts) {
        modalBlocking = true;
      }
      if (def.opaqueSurface && region.kind === "full") {
        opaqueFullSurface = true;
      }
      if (def.source === "plugin" && EMBEDDED_PLUGIN_STAGE_SLOTS.has(def.slot) && region.kind === "full") {
        embeddedPluginStage = true;
      }
    }

    resolvedWithOrder.push({
      layer: {
        blocksStageShortcuts: def.blocksStageShortcuts,
        builtinId: def.builtinId,
        hidden,
        id: def.id,
        opaqueSurface: def.opaqueSurface,
        pointerMode: def.pointerMode,
        region,
        render: def.render,
        slot: def.slot,
        source: def.source,
        suppressed,
        zIndex,
      },
      orderIndex: index,
    });
  }

  resolvedWithOrder.sort((left, right) => left.layer.zIndex - right.layer.zIndex || left.orderIndex - right.orderIndex);

  return {
    embeddedPluginStage,
    layers: resolvedWithOrder.map((entry) => entry.layer),
    modalBlocking,
    opaqueFullSurface,
    suppressedBuiltins,
  };
}
