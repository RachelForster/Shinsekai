import type { ReactNode } from "react";

import type { ChatWindowTopBarPolicy } from "../../shared/platform/types";
import "./chat-stage.css";
import { ChatStageDialogArea } from "./components/ChatStageDialogArea";
import { ChatStageDialogs } from "./components/ChatStageDialogs";
import { ChatStageRootOverlays } from "./components/ChatStageRootOverlays";
import { ChatStageScene } from "./components/ChatStageScene";
import { ChatWindowTopBarSlot, type ChatWindowTopBarSlotRenderContext } from "./components/ChatWindowTopBarSlot";
import { PluginPageOverlay } from "./components/PluginPageOverlay";
import { StandaloneDesktopResizeHandles } from "./components/StageLayers";
import { useChatStagePageController } from "./controllers/useChatStagePageController";

export interface ChatStagePageProps {
  renderWindowTopBarSlot?: (context: ChatWindowTopBarSlotRenderContext) => ReactNode;
  windowTopBar?: ChatWindowTopBarPolicy;
}

export function ChatStagePage({ renderWindowTopBarSlot, windowTopBar }: ChatStagePageProps = {}) {
  const controller = useChatStagePageController({ windowTopBar });
  const { composer, desktop, historyReplay, pluginOverlay, stage, state } = controller;

  return (
    <>
      {pluginOverlay.overlayTarget ? (
        <PluginPageOverlay
          behavior={state.behavior}
          onClose={pluginOverlay.closePluginPageOverlay}
          subscribeBehaviorEvents={pluginOverlay.subscribeBehaviorEvents}
          target={pluginOverlay.overlayTarget}
        />
      ) : null}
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
          data-mini-avatar={stage.miniAvatarActive ? "true" : "false"}
          data-viewport-vn={stage.vnDialogActive ? "true" : "false"}
          data-standalone={stage.standalone ? "true" : "false"}
          data-replaying={historyReplay.replaying ? "true" : undefined}
          data-replay-recording={historyReplay.capturingReplay ? "true" : undefined}
          data-background={stage.transparentBackground ? "transparent" : "media"}
          data-click-through={desktop.clickThroughEnabled ? "true" : "false"}
          data-stat-visible={stage.statsVisible && !stage.miniAvatarActive ? "true" : "false"}
          data-token-visible={stage.tokenUsageVisible && !stage.miniAvatarActive ? "true" : "false"}
          style={stage.stageStyle}
        >
          <ChatStageScene controller={controller} />
          <ChatStageDialogArea controller={controller} />
          <ChatStageDialogs controller={controller} />
        </main>
      </div>
      <ChatStageRootOverlays controller={controller} />
    </>
  );
}
