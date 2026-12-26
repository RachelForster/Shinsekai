import { canConnectRemotePc } from "../../../../shared/platform/runtimeTarget";
import { runtimeStatusText, transportStatusText } from "../../chatStageUtils";
import { parseNovelHud } from "../../components/NovelChapterDrawer";
import { PhoneStageTopBar } from "../../components/PhoneStageTopBar";
import { TopStageTools } from "../../components/TopStageTools";
import { chatStageSpriteCharacterName } from "../../state/sprites";
import { ChatThemePicker } from "../../theme/ChatThemePicker";
import { buildChatStagePluginContext, defineBuiltinStageLayer } from "../builtinContract";

export const stageLayer = defineBuiltinStageLayer(({ controller, layerManager, layerManagerOpen = false, t }) => {
  const { desktop, historyReplay, modals, pluginOverlay, runtime, stage, viewModel } = controller;
  const novelHud = parseNovelHud(viewModel.behavior);
  const novelProgressLabel = novelHud
    ? t("novel.drawer.progress", {
        chapter: Math.min(novelHud.chapterIndex + 1, novelHud.totalChapters),
        current: Math.min(novelHud.chunkIndex + 1, novelHud.totalChunks),
        total: novelHud.totalChunks,
      })
    : undefined;
  const status = historyReplay.activeReplay ? "replaying" : viewModel.statusText;

  // On a phone the bar is back, name and stats; everything else the tools offer is in the "more" drawer.
  const renderPhoneBar = (hidden: boolean) => {
    const cast = [...new Set(viewModel.sprites.map(chatStageSpriteCharacterName).filter(Boolean))];
    const { transportMode, transportState } = viewModel;
    const offline = !historyReplay.activeReplay && transportState !== "connected";
    const statusLabel = [
      offline ? transportStatusText(t, transportState, transportMode) : "",
      // Without a connection, what the chat was last doing no longer tells anything; polling may still keep up.
      offline && transportState !== "polling" ? "" : runtimeStatusText(t, status, "plain"),
      novelProgressLabel ?? "",
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <PhoneStageTopBar
        hidden={hidden}
        name={cast.join(" · ") || viewModel.dialogCharacterName}
        offline={offline}
        onBack={stage.openWorkspace}
        stats={stage.statsVisible ? viewModel.stats : []}
        status={statusLabel}
      >
        <ChatThemePicker onOpenChange={modals.setThemePickerOpen} open={modals.themePickerOpen} trigger={false} />
        {layerManager}
      </PhoneStageTopBar>
    );
  };

  return {
    builtinId: "top-tools",
    id: "builtin:top-tools",
    modes: { miniAvatar: false },
    order: 20,
    pointerMode: "hitbox",
    render: ({ hidden }) =>
      stage.phoneLayoutActive ? (
        renderPhoneBar(hidden)
      ) : (
        <TopStageTools
          agentWorkOpen={modals.agentWork.isOpen}
          autoHide={
            !historyReplay.activeReplay && runtime.runtimeConfig.immersiveMode && runtime.runtimeConfig.autoHideTopTools
          }
          hidden={hidden}
          layerManager={layerManager}
          layerManagerOpen={layerManagerOpen}
          miniAvatarDisabled={historyReplay.replaying}
          novelProgressLabel={novelProgressLabel}
          onAgentWorkToggle={
            stage.standaloneRuntime
              ? undefined
              : () => (modals.agentWork.isOpen ? modals.agentWork.close() : modals.agentWork.open())
          }
          onCloseDesktopWindow={desktop.closeSurface}
          onEnterMiniAvatar={
            stage.remoteMobileAccess && !desktop.androidFloatingAvailable ? undefined : desktop.enterMiniAvatarMode
          }
          onOpenNovelChapters={novelHud ? () => modals.setNovelDrawerOpen(true) : undefined}
          onOpenPluginPage={pluginOverlay.openPluginPage}
          onOpenRuntimeMode={
            !desktop.desktopApp && canConnectRemotePc() ? () => modals.setRuntimeModeOpen(true) : undefined
          }
          onOpenWorkspace={!desktop.desktopApp ? stage.openWorkspace : undefined}
          onThemePickerOpenChange={modals.setThemePickerOpen}
          onTokenUsageOpenChange={modals.setTokenUsageOpen}
          pluginContext={buildChatStagePluginContext(controller)}
          standaloneDesktopWindow={desktop.standaloneDesktopWindow}
          status={status}
          themePickerOpen={modals.themePickerOpen}
          tokenUsageAvailable
          tokenUsageOpen={modals.tokenUsageOpen}
          transportMode={viewModel.transportMode}
          transportState={viewModel.transportState}
        />
      ),
    slot: "chrome",
    source: "builtin",
    visible: ({ miniAvatarActive }) => viewModel.layers.toolbar && !miniAvatarActive,
  };
});
