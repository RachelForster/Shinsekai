import "./chat-stage.css";
import { ChatStageDialogArea } from "./components/ChatStageDialogArea";
import { ChatStageDialogs } from "./components/ChatStageDialogs";
import { ChatStageRootOverlays } from "./components/ChatStageRootOverlays";
import { ChatStageScene } from "./components/ChatStageScene";
import { PluginPageOverlay } from "./components/PluginPageOverlay";
import { useChatStagePageController } from "./controllers/useChatStagePageController";

export function ChatStagePage() {
  const controller = useChatStagePageController();
  const { composer, desktop, historyReplay, pluginOverlay, stage, state } = controller;

  const stageOverlay = pluginOverlay.overlayTarget?.mode === "stage" ? pluginOverlay.overlayTarget : null;
  const floatingOverlay =
    pluginOverlay.overlayTarget && pluginOverlay.overlayTarget.mode !== "stage" ? pluginOverlay.overlayTarget : null;

  return (
    <>
      {floatingOverlay ? (
        <PluginPageOverlay
          behavior={state.behavior}
          onClose={pluginOverlay.closePluginPageOverlay}
          subscribeBehaviorEvents={pluginOverlay.subscribeBehaviorEvents}
          target={floatingOverlay}
        />
      ) : null}
      <main
        ref={composer.stageRef}
        className="chat-stage"
        data-mini-avatar={stage.miniAvatarActive ? "true" : "false"}
        data-plugin-stage={stage.pluginStageEmbedded ? "true" : "false"}
        data-viewport-vn={stage.vnDialogActive ? "true" : "false"}
        data-standalone={stage.standalone ? "true" : "false"}
        data-replaying={historyReplay.replaying ? "true" : undefined}
        data-replay-recording={historyReplay.capturingReplay ? "true" : undefined}
        data-background={stage.transparentBackground ? "transparent" : "media"}
        data-click-through={desktop.clickThroughEnabled ? "true" : "false"}
        data-stat-visible={stage.statsVisible && !stage.miniAvatarActive ? "true" : "false"}
        data-token-visible={stage.tokenUsageVisible && !stage.miniAvatarActive ? "true" : "false"}
        onContextMenuCapture={desktop.handleStageContextMenu}
        onFocusCapture={desktop.handleStageFocus}
        onPointerDownCapture={desktop.handleStagePointerDown}
        onPointerLeave={desktop.handleStagePointerLeave}
        onPointerMoveCapture={desktop.handleStagePointerMove}
        style={stage.stageStyle}
      >
        <ChatStageScene controller={controller} />
        {stageOverlay ? (
          <PluginPageOverlay
            behavior={state.behavior}
            inlineStage
            onClose={pluginOverlay.closePluginPageOverlay}
            onStageSurfaceChange={stage.handleStageSurfaceChange}
            stageMedia={stage.stageMedia}
            subscribeBehaviorEvents={pluginOverlay.subscribeBehaviorEvents}
            target={stageOverlay}
          />
        ) : null}
        <ChatStageDialogArea controller={controller} />
        <ChatStageDialogs controller={controller} />
      </main>
      <ChatStageRootOverlays controller={controller} />
    </>
  );
}
