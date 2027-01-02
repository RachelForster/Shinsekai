import { useMemo, type ReactNode } from "react";

import { useI18n } from "../../shared/i18n";
import type { ChatWindowTopBarPolicy } from "../../shared/platform/types";
import { P2pConnectionBanner } from "../runtime-mode/P2pConnectionBanner";
import "./chat-stage.css";
import { ChatSoundPlayer } from "./audio/ChatSoundPlayer";
import { ChatStageRootOverlays } from "./components/ChatStageRootOverlays";
import { ChatWindowTopBarSlot, type ChatWindowTopBarSlotRenderContext } from "./components/ChatWindowTopBarSlot";
import { StandaloneDesktopResizeHandles } from "./components/StageLayers";
import { useChatStagePageController } from "./controllers/useChatStagePageController";
import { usePhoneKeyboardInset } from "./hooks/usePhoneKeyboardInset";
import { useSpeakerPortraitCharacters } from "./hooks/useSpeakerPortraitCharacters";
import { buildBuiltinStageLayers } from "./layers/builtinRegistry";
import { resolveStageLayers } from "./layers/resolver";
import { StageLayerProvider, useRegisteredStageLayers } from "./layers/StageLayerContext";
import { StageLayerHost } from "./layers/StageLayerHost";
import { StageLayerManagerPopover } from "./layers/StageLayerManagerPopover";
import type { StageLayerDefinition } from "./layers/types";

export interface ChatStagePageProps {
  extraLayers?: StageLayerDefinition[];
  renderWindowTopBarSlot?: (context: ChatWindowTopBarSlotRenderContext) => ReactNode;
  windowTopBar?: ChatWindowTopBarPolicy;
}

function ChatStagePageInner({ renderWindowTopBarSlot, windowTopBar }: Omit<ChatStagePageProps, "extraLayers">) {
  const { t } = useI18n();
  const registeredExtraLayers = useRegisteredStageLayers();
  const controller = useChatStagePageController({ registeredExtraLayers, windowTopBar });
  const { composer, desktop, dialogPlayback, historyReplay, layers, pluginOverlay, runtime, stage, state, viewModel } =
    controller;
  usePhoneKeyboardInset(composer.stageRef, stage.phoneLayoutActive);
  const speakerPortraitCharacters = useSpeakerPortraitCharacters(runtime.speakerPortraitEnabled);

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
          ...buildBuiltinStageLayers({
            controller,
            layerManager,
            layerManagerOpen: layers.layerManagerOpen,
            speakerPortraitCharacters,
            t,
          }),
          ...layers.nonBuiltinLayers,
        ],
        layers.resolveCtx,
      ),
    [
      controller,
      layerManager,
      layers.layerManagerOpen,
      layers.nonBuiltinLayers,
      layers.resolveCtx,
      speakerPortraitCharacters,
      t,
    ],
  );

  return (
    <>
      <div
        className="chat-stage-window"
        data-standalone-desktop={desktop.standaloneDesktopWindow ? "true" : "false"}
        data-window-topbar-source={stage.windowTopBarSource}
        data-window-topbar-visible={stage.windowTopBarVisible ? "true" : "false"}
        onContextMenuCapture={desktop.handleStageContextMenu}
        onFocusCapture={desktop.handleStageFocus}
        onPointerDownCapture={desktop.handleStagePointerDown}
        onPointerLeave={desktop.handleStagePointerLeave}
        onPointerMoveCapture={desktop.handleStagePointerMove}
      >
        <StandaloneDesktopResizeHandles hidden={!desktop.standaloneDesktopWindow || stage.miniAvatarActive} />
        <ChatWindowTopBarSlot
          onClose={desktop.closeSurface}
          renderSlot={renderWindowTopBarSlot}
          source={stage.windowTopBarSource}
          visible={stage.windowTopBarVisible}
        />
        <main
          ref={composer.stageRef}
          className="chat-stage"
          data-background={stage.transparentBackground ? "transparent" : "media"}
          data-blocking-overlay={stage.modalOpen ? "true" : undefined}
          data-click-through={desktop.clickThroughEnabled ? "true" : "false"}
          data-desktop-dock={stage.desktopDockActive ? "true" : "false"}
          data-desktop-window={desktop.standaloneDesktopWindow ? "true" : "false"}
          data-mini-avatar={stage.miniAvatarActive ? "true" : "false"}
          data-mobile-stage={stage.mobileStageActive ? "true" : "false"}
          data-phone-layout={stage.phoneLayoutActive ? "true" : "false"}
          data-plugin-stage={stage.pluginStageEmbedded ? "true" : "false"}
          data-replay-recording={historyReplay.capturingReplay ? "true" : undefined}
          data-replaying={historyReplay.replaying ? "true" : undefined}
          data-sprite-slots={stage.spriteSlotCount}
          data-stage-layered="true"
          data-stage-tier={stage.stageTier}
          data-standalone={stage.standalone ? "true" : "false"}
          data-stat-visible={
            stage.statsVisible && !stage.miniAvatarActive && !stage.phoneLayoutActive ? "true" : "false"
          }
          data-token-visible={stage.tokenUsageVisible && !stage.miniAvatarActive ? "true" : "false"}
          data-viewport-vn={stage.vnDialogActive ? "true" : "false"}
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
          {/* Inside the stage, so that it wears the chat theme; its dialog opens outside, where a long press may paste. */}
          <P2pConnectionBanner onManage={() => controller.modals.setRuntimeModeOpen(true)} variant="stage" />
        </main>
      </div>
      <ChatStageRootOverlays controller={controller} />
    </>
  );
}

export function ChatStagePage({ extraLayers, renderWindowTopBarSlot, windowTopBar }: ChatStagePageProps = {}) {
  return (
    <StageLayerProvider extraLayers={extraLayers}>
      <ChatStagePageInner renderWindowTopBarSlot={renderWindowTopBarSlot} windowTopBar={windowTopBar} />
    </StageLayerProvider>
  );
}
