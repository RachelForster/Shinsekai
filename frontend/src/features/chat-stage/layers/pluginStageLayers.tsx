import type {
  ChatBehaviorState,
  PluginBehaviorEvent,
  PluginStageLayerChrome,
  PluginStageLayerPointerMode,
  PluginStageLayerSlot,
} from "../../../shared/platform/types";
import type { PluginPageTarget } from "../../../shared/plugin/PluginSlot";
import { PluginPageOverlay, type PluginStageMediaSnapshot } from "../components/PluginPageOverlay";
import type { BuiltinStageLayerId, StageLayerDefinition, StageLayerRegion } from "./types";
import {
  computeStageLayerZIndex,
  normalizeLayerRegion,
  PLUGIN_ALLOWED_STAGE_SLOTS,
  PLUGIN_REPLACEABLE_LAYERS,
} from "./zIndex";

export interface ActivePluginStageLayer {
  chrome?: PluginStageLayerChrome;
  floatingOverride: boolean;
  hiddenOverride: boolean;
  interactiveOverride?: boolean;
  keepMounted: boolean;
  key: string;
  opaqueSurface?: boolean;
  order: number;
  pointerMode?: PluginStageLayerPointerMode;
  region?: StageLayerRegion;
  replaces: BuiltinStageLayerId[];
  slot?: PluginStageLayerSlot;
  source: "local" | "server";
  target: PluginPageTarget;
}

export function resolvePluginBaseSlot(layer: ActivePluginStageLayer): PluginStageLayerSlot {
  const explicit = layer.slot ?? layer.target.stageLayer?.slot;
  if (explicit && PLUGIN_ALLOWED_STAGE_SLOTS.has(explicit)) {
    return explicit;
  }
  if (layer.target.mode === "layer") {
    return "midground";
  }
  return "floating";
}

function resolvePluginReplaces(layer: ActivePluginStageLayer, isFloating: boolean): BuiltinStageLayerId[] {
  if (isFloating) {
    return [];
  }
  const explicitReplaces = layer.replaces.length > 0 ? layer.replaces : layer.target.stageLayer?.replaces;
  if (explicitReplaces && explicitReplaces.length > 0) {
    return explicitReplaces.filter((id): id is BuiltinStageLayerId =>
      PLUGIN_REPLACEABLE_LAYERS.has(id as BuiltinStageLayerId),
    );
  }
  return [];
}

function resolvePluginRegion(
  layer: ActivePluginStageLayer,
  effectiveSlot: PluginStageLayerSlot,
  isFloating: boolean,
): StageLayerRegion {
  if (isFloating) {
    return { kind: "full" };
  }
  const raw = layer.region ?? layer.target.stageLayer?.region;
  if (raw) {
    return normalizeLayerRegion(raw);
  }
  return effectiveSlot === "hud" ? { anchor: "top-left", kind: "dock" } : { kind: "full" };
}

export function buildPluginStageLayers({
  activeLayers,
  behavior,
  onCloseLayer,
  onSetLayerFloating,
  onSetLayerInteractive,
  stageMedia,
  subscribeBehaviorEvents,
}: {
  activeLayers: readonly ActivePluginStageLayer[];
  behavior?: ChatBehaviorState | null;
  onCloseLayer: (key: string) => void;
  onSetLayerFloating: (key: string, floating: boolean) => void;
  onSetLayerInteractive: (key: string, interactive: boolean) => void;
  stageMedia: PluginStageMediaSnapshot | null;
  subscribeBehaviorEvents: (listener: (event: PluginBehaviorEvent) => void, pluginId?: string) => () => void;
}): StageLayerDefinition[] {
  const prepared = activeLayers.map((layer) => {
    const baseSlot = resolvePluginBaseSlot(layer);
    const isFloating = baseSlot === "floating" || layer.floatingOverride;
    const effectiveSlot: PluginStageLayerSlot = isFloating ? "floating" : baseSlot;
    const region = resolvePluginRegion(layer, effectiveSlot, isFloating);
    const replaces = resolvePluginReplaces(layer, isFloating);
    const configuredPointerMode = layer.pointerMode ?? layer.target.stageLayer?.pointerMode;
    const interactive =
      isFloating ||
      (layer.interactiveOverride !== undefined ? layer.interactiveOverride : configuredPointerMode !== "none");
    const pointerMode = isFloating ? "hitbox" : interactive ? "auto" : "none";
    const explicitOpaque = layer.opaqueSurface ?? layer.target.stageLayer?.opaqueSurface;
    const opaqueSurface = isFloating
      ? false
      : explicitOpaque !== undefined
        ? explicitOpaque
        : effectiveSlot === "backdrop" || effectiveSlot === "cg";
    const requestedChrome = layer.chrome ?? layer.target.stageLayer?.chrome ?? "auto";
    const zIndex = computeStageLayerZIndex(effectiveSlot, layer.order, "plugin");
    return {
      baseSlot,
      effectiveSlot,
      interactive,
      isFloating,
      layer,
      opaqueSurface,
      pointerMode,
      region,
      replaces,
      requestedChrome,
      zIndex,
    } as const;
  });

  // Avoid stacking multiple full-viewport auto-chrome bars on top of each other.
  let topFullAutoBarKey: string | null = null;
  let topFullAutoBarZ = -1;
  for (const item of prepared) {
    if (
      !item.isFloating &&
      item.region.kind === "full" &&
      item.requestedChrome === "auto" &&
      item.zIndex >= topFullAutoBarZ
    ) {
      topFullAutoBarZ = item.zIndex;
      topFullAutoBarKey = item.layer.key;
    }
  }

  return prepared.map((item) => {
    const {
      baseSlot,
      effectiveSlot,
      interactive,
      isFloating,
      layer,
      opaqueSurface,
      pointerMode,
      region,
      replaces,
      requestedChrome,
    } = item;
    let resolvedChrome: PluginStageLayerChrome = requestedChrome;
    if (isFloating) {
      resolvedChrome = requestedChrome === "none" ? "none" : "bar";
    } else if (requestedChrome === "auto") {
      if (region.kind === "full") {
        resolvedChrome = layer.key === topFullAutoBarKey ? "bar" : "none";
      } else {
        resolvedChrome = "pill";
      }
    }

    const legacyModes = layer.target.mode === "overlay" ? { cg: true, miniAvatar: true, replay: true } : undefined;

    return {
      blocksStageShortcuts: isFloating,
      id: `plugin:${layer.key}`,
      keepMountedWhenHidden: layer.keepMounted,
      ...(legacyModes ? { modes: legacyModes } : {}),
      opaqueSurface,
      order: layer.order,
      pointerMode,
      region,
      render: () => (
        <PluginPageOverlay
          behavior={behavior}
          chrome={resolvedChrome}
          floating={isFloating}
          inlineStage={!isFloating}
          interactive={interactive}
          layerId={layer.key}
          layerSlot={effectiveSlot}
          onClose={() => onCloseLayer(layer.key)}
          onLayerFloatingChange={
            baseSlot !== "floating" ? (nextFloating) => onSetLayerFloating(layer.key, nextFloating) : undefined
          }
          onLayerInteractiveChange={(nextInteractive) => onSetLayerInteractive(layer.key, nextInteractive)}
          renderInlineFloating
          stageMedia={!isFloating ? stageMedia : null}
          subscribeBehaviorEvents={subscribeBehaviorEvents}
          syncHostTheme
          target={layer.target}
        />
      ),
      replaces,
      slot: effectiveSlot,
      source: "plugin",
    };
  });
}
