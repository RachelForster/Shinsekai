import { useCallback, useEffect, useMemo, useState } from "react";

import type { ChatBehaviorState } from "../../../shared/platform/types";
import type { ChatStageSprite, ChatStageState, ChatStageViewModel } from "../chatState";
import type { PluginStageMediaSnapshot } from "../components/PluginPageOverlay";
import { buildPluginStageLayers, resolvePluginBaseSlot } from "../layers/pluginStageLayers";
import { resolveStageLayers } from "../layers/resolver";
import type { ManagedPluginLayerItem } from "../layers/StageLayerManagerPopover";
import type { StageLayerDefinition, StageLayerResolveContext } from "../layers/types";
import type { useChatStagePluginOverlayController } from "./useChatStagePluginOverlayController";

export interface UseChatStageLayerCompositionOptions {
  activeReplay: unknown;
  behavior?: ChatBehaviorState | null;
  miniAvatarActive: boolean;
  pluginOverlay: ReturnType<typeof useChatStagePluginOverlayController>;
  registeredExtraLayers: readonly StageLayerDefinition[];
  replayState: ChatStageState["replay"];
  sessionId?: string;
  stageSprites: readonly ChatStageSprite[];
  viewModel: ChatStageViewModel;
}

export function useChatStageLayerComposition({
  activeReplay,
  behavior,
  miniAvatarActive,
  pluginOverlay,
  registeredExtraLayers,
  replayState,
  sessionId,
  stageSprites,
  viewModel,
}: UseChatStageLayerCompositionOptions) {
  const [layerManagerOpen, setLayerManagerOpen] = useState(false);
  const [failedLayerIds, setFailedLayerIds] = useState<string[]>([]);

  useEffect(() => {
    setFailedLayerIds([]);
  }, [sessionId]);

  const handleLayerError = useCallback((layerId: string) => {
    setFailedLayerIds((current) => (current.includes(layerId) ? current : [...current, layerId]));
  }, []);

  const resolveCtx: StageLayerResolveContext = useMemo(
    () => ({
      cgActive: viewModel.layers.cg,
      failedLayerIds: new Set(failedLayerIds),
      hiddenLayerIds: new Set(
        pluginOverlay.activeLayers.filter((layer) => layer.hiddenOverride).map((layer) => `plugin:${layer.key}`),
      ),
      miniAvatarActive,
      replayActive: Boolean(activeReplay || replayState),
    }),
    [activeReplay, failedLayerIds, miniAvatarActive, pluginOverlay.activeLayers, replayState, viewModel.layers.cg],
  );

  const prePluginLayers = useMemo(
    () =>
      buildPluginStageLayers({
        activeLayers: pluginOverlay.activeLayers,
        behavior,
        onCloseLayer: pluginOverlay.closePluginLayer,
        onSetLayerFloating: pluginOverlay.setLayerFloating,
        onSetLayerInteractive: pluginOverlay.setLayerInteractive,
        stageMedia: null,
        subscribeBehaviorEvents: pluginOverlay.subscribeBehaviorEvents,
      }),
    [
      behavior,
      pluginOverlay.activeLayers,
      pluginOverlay.closePluginLayer,
      pluginOverlay.setLayerFloating,
      pluginOverlay.setLayerInteractive,
      pluginOverlay.subscribeBehaviorEvents,
    ],
  );

  const preResolution = useMemo(
    () => resolveStageLayers([...prePluginLayers, ...registeredExtraLayers], resolveCtx),
    [prePluginLayers, registeredExtraLayers, resolveCtx],
  );

  const pluginStageEmbedded = preResolution.embeddedPluginStage;
  const opaqueFullSurface = preResolution.opaqueFullSurface;
  const modalBlocking = preResolution.modalBlocking;
  const statsVisible = viewModel.stats.length > 0 && !preResolution.suppressedBuiltins.has("stats");

  const hasNonFloatingPluginLayer = pluginOverlay.activeLayers.some(
    (layer) => resolvePluginBaseSlot(layer) !== "floating" && !layer.hiddenOverride,
  );
  const stageMedia: PluginStageMediaSnapshot | null = useMemo(() => {
    if (!hasNonFloatingPluginLayer) {
      return null;
    }
    const motions: Record<string, { motion: string; seq: number }> = {};
    for (const [charKey, entry] of Object.entries(viewModel.spriteMotions)) {
      motions[charKey] = { motion: entry.motion, seq: entry.seq };
    }
    const visibleLayers: string[] = [];
    if (!miniAvatarActive) {
      if (viewModel.layers.background && !preResolution.suppressedBuiltins.has("background")) {
        visibleLayers.push("background");
      }
      if (viewModel.layers.cg && !preResolution.suppressedBuiltins.has("cg")) visibleLayers.push("cg");
      if (viewModel.layers.sprites && !preResolution.suppressedBuiltins.has("sprites")) {
        visibleLayers.push("sprites");
      }
      if (viewModel.layers.dialog) visibleLayers.push("dialog");
      if (viewModel.layers.input) visibleLayers.push("input");
      if (viewModel.layers.options) visibleLayers.push("options");
      if (statsVisible) visibleLayers.push("stats");
    }
    return {
      dialogVisible: viewModel.layers.dialog,
      embedded: pluginStageEmbedded,
      inputVisible: viewModel.layers.input,
      motions,
      speaker: viewModel.dialogCharacterName ?? "",
      sprites: stageSprites.map((sprite) => ({
        characterName: sprite.characterName ?? "",
        path: sprite.path ?? "",
      })),
      status: viewModel.status,
      visibleLayers,
    };
  }, [
    hasNonFloatingPluginLayer,
    miniAvatarActive,
    pluginStageEmbedded,
    preResolution.suppressedBuiltins,
    stageSprites,
    statsVisible,
    viewModel.dialogCharacterName,
    viewModel.layers.background,
    viewModel.layers.cg,
    viewModel.layers.dialog,
    viewModel.layers.input,
    viewModel.layers.options,
    viewModel.layers.sprites,
    viewModel.spriteMotions,
    viewModel.status,
  ]);

  const pluginRenderLayers = useMemo(
    () =>
      buildPluginStageLayers({
        activeLayers: pluginOverlay.activeLayers,
        behavior,
        onCloseLayer: pluginOverlay.closePluginLayer,
        onSetLayerFloating: pluginOverlay.setLayerFloating,
        onSetLayerInteractive: pluginOverlay.setLayerInteractive,
        stageMedia,
        subscribeBehaviorEvents: pluginOverlay.subscribeBehaviorEvents,
      }),
    [
      behavior,
      pluginOverlay.activeLayers,
      pluginOverlay.closePluginLayer,
      pluginOverlay.setLayerFloating,
      pluginOverlay.setLayerInteractive,
      pluginOverlay.subscribeBehaviorEvents,
      stageMedia,
    ],
  );

  const managedPluginLayers: ManagedPluginLayerItem[] = useMemo(
    () =>
      pluginOverlay.activeLayers.map((layer) => ({
        baseSlot: resolvePluginBaseSlot(layer),
        floatingOverride: layer.floatingOverride,
        hiddenOverride: layer.hiddenOverride,
        key: layer.key,
        pageId: layer.target.pageId,
        pluginId: layer.target.pluginId,
        title: typeof layer.target.payload?.title === "string" ? layer.target.payload.title : undefined,
      })),
    [pluginOverlay.activeLayers],
  );

  const nonBuiltinLayers = useMemo(
    () => [...pluginRenderLayers, ...registeredExtraLayers],
    [pluginRenderLayers, registeredExtraLayers],
  );

  return {
    handleLayerError,
    layerManagerOpen,
    managedPluginLayers,
    modalBlocking,
    nonBuiltinLayers,
    opaqueFullSurface,
    pluginStageEmbedded,
    resolveCtx,
    setLayerManagerOpen,
    stageMedia,
    statsVisible,
  };
}
