import { canConnectRemotePc } from "../../../../shared/platform/runtimeTarget";
import { parseNovelHud } from "../../components/NovelChapterDrawer";
import { TopStageTools } from "../../components/TopStageTools";
import { buildChatStagePluginContext, defineBuiltinStageLayer } from "../builtinContract";

export const stageLayer = defineBuiltinStageLayer(({ controller, layerManager, layerManagerOpen = false, t }) => {
  const { desktop, historyReplay, modals, pluginOverlay, runtime, stage, viewModel } = controller;
  const novelHud = parseNovelHud(viewModel.behavior);

  return {
    builtinId: "top-tools",
    id: "builtin:top-tools",
    modes: { miniAvatar: false },
    order: 20,
    pointerMode: "hitbox",
    render: ({ hidden }) => (
      <TopStageTools
        agentWorkOpen={modals.agentWork.isOpen}
        autoHide={
          !historyReplay.activeReplay && runtime.runtimeConfig.immersiveMode && runtime.runtimeConfig.autoHideTopTools
        }
        hidden={hidden}
        layerManager={layerManager}
        layerManagerOpen={layerManagerOpen}
        miniAvatarDisabled={historyReplay.replaying}
        novelProgressLabel={
          novelHud
            ? t("novel.drawer.progress", {
                chapter: Math.min(novelHud.chapterIndex + 1, novelHud.totalChapters),
                current: Math.min(novelHud.chunkIndex + 1, novelHud.totalChunks),
                total: novelHud.totalChunks,
              })
            : undefined
        }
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
        phoneLayout={stage.phoneLayoutActive}
        pluginContext={buildChatStagePluginContext(controller)}
        standaloneDesktopWindow={desktop.standaloneDesktopWindow}
        status={historyReplay.activeReplay ? "replaying" : viewModel.statusText}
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
