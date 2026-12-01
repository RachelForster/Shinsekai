import { useMemo } from "react";

import { useI18n } from "../../shared/i18n";
import "./chat-stage.css";
import { ChatSoundPlayer } from "./audio/ChatSoundPlayer";
import { ChatStageRootOverlays } from "./components/ChatStageRootOverlays";
import { useChatStagePageController } from "./controllers/useChatStagePageController";
import { buildBuiltinOverlayLayers } from "./layers/builtinOverlayLayers";
import { buildBuiltinSceneLayers } from "./layers/builtinSceneLayers";
import { resolveStageLayers } from "./layers/resolver";
import { StageLayerProvider, useRegisteredStageLayers } from "./layers/StageLayerContext";
import { StageLayerHost } from "./layers/StageLayerHost";
import { StageLayerManagerPopover } from "./layers/StageLayerManagerPopover";
import type { StageLayerDefinition } from "./layers/types";

export interface ChatStagePageProps {
  extraLayers?: StageLayerDefinition[];
}

function ChatStagePageInner() {
  const { t } = useI18n();
  const registeredExtraLayers = useRegisteredStageLayers();
  const controller = useChatStagePageController({ registeredExtraLayers });
  const { composer, desktop, dialogPlayback, historyReplay, layers, pluginOverlay, runtime, stage, state, viewModel } =
    controller;

  const layerManager =
    layers.managedPluginLayers.length > 0 ? (
      <StageLayerManagerPopover
        layers={layers.managedPluginLayers}
        onCloseLayer={pluginOverlay.closePluginLayer}
        onOpenChange={layers.setLayerManagerOpen}
        onResetLayers={pluginOverlay.resetLayerOverrides}
        onSetFloating={pluginOverlay.setLayerFloating}
        onToggleHidden={pluginOverlay.toggleLayerHidden}
        open={layers.layerManagerOpen}
      />
    ) : null;

  const resolvedStage = useMemo(
    () =>
      resolveStageLayers(
        [
          ...buildBuiltinSceneLayers(controller, {
            layerManager,
            layerManagerOpen: layers.layerManagerOpen,
            t,
          }),
          ...buildBuiltinOverlayLayers(controller, t),
          ...layers.nonBuiltinLayers,
        ],
        layers.resolveCtx,
      ),
    [controller, layerManager, layers.layerManagerOpen, layers.nonBuiltinLayers, layers.resolveCtx, t],
  );

  return (
    <>
      <main
        ref={composer.stageRef}
        className="chat-stage"
        data-background={stage.transparentBackground ? "transparent" : "media"}
        data-click-through={desktop.clickThroughEnabled ? "true" : "false"}
        data-mini-avatar={stage.miniAvatarActive ? "true" : "false"}
        data-plugin-stage={stage.pluginStageEmbedded ? "true" : "false"}
        data-replay-recording={historyReplay.capturingReplay ? "true" : undefined}
        data-replaying={historyReplay.replaying ? "true" : undefined}
        data-stage-layered="true"
        data-standalone={stage.standalone ? "true" : "false"}
        data-stat-visible={stage.statsVisible && !stage.miniAvatarActive ? "true" : "false"}
        data-token-visible={stage.tokenUsageVisible && !stage.miniAvatarActive ? "true" : "false"}
        data-viewport-vn={stage.vnDialogActive ? "true" : "false"}
        onContextMenuCapture={desktop.handleStageContextMenu}
        onFocusCapture={desktop.handleStageFocus}
        onPointerDownCapture={desktop.handleStagePointerDown}
        onPointerLeave={desktop.handleStagePointerLeave}
        onPointerMoveCapture={desktop.handleStagePointerMove}
        style={stage.stageStyle}
      >
        <ChatSoundPlayer
          ambientEffects={state.ambientEffects}
          bgmPath={viewModel.bgmPath}
          bgmVolume={runtime.runtimeConfig.bgmVolume}
          commands={state.audioCommands}
          effectVolume={runtime.runtimeConfig.effectVolume}
          key={state.sessionId}
          onPlaybackSignal={dialogPlayback.handlePlaybackSignal}
          ref={historyReplay.soundPlayerRef}
          voicePaused={Boolean(state.replay?.paused)}
        />
        <StageLayerHost onLayerError={layers.handleLayerError} resolvedLayers={resolvedStage.layers} />
      </main>
      <ChatStageRootOverlays controller={controller} />
    </>
  );
}

export function ChatStagePage({ extraLayers }: ChatStagePageProps = {}) {
  return (
    <StageLayerProvider extraLayers={extraLayers}>
      <ChatStagePageInner />
    </StageLayerProvider>
  );
}
