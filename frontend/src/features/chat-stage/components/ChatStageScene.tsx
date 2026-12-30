import { useI18n } from "../../../shared/i18n";
import { canConnectRemotePc } from "../../../shared/platform/runtimeTarget";
import { ChatSoundPlayer } from "../audio/ChatSoundPlayer";
import type { ChatStagePageController } from "../controllers/useChatStagePageController";
import { runtimeSpriteFraming, runtimeSpriteScale } from "../runtimeConfig";
import {
  CgLayer,
  AmbientLayer,
  BackgroundLayer,
  BusyLayer,
  EffectImageLayer,
  NotificationLayer,
  SpriteLayer,
  StatLayer,
  TokenUsageLayer,
} from "./StageLayers";
import { parseNovelHud } from "./NovelChapterDrawer";
import { ReactionBubble } from "./ReactionBubble";
import { StoryDebugPanel } from "./StoryDebugPanel";
import { TopStageTools } from "./TopStageTools";

export interface ChatStageSceneProps {
  controller: ChatStagePageController;
}

export function ChatStageScene({ controller }: ChatStageSceneProps) {
  const { t } = useI18n();
  const { desktop, dialogPlayback, historyReplay, modals, pluginOverlay, runtime, stage, state, viewModel } =
    controller;
  const novelHud = parseNovelHud(viewModel.behavior);

  return (
    <>
      <TopStageTools
        autoHide={
          !historyReplay.activeReplay && runtime.runtimeConfig.immersiveMode && runtime.runtimeConfig.autoHideTopTools
        }
        hidden={!viewModel.layers.toolbar || stage.miniAvatarActive}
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
        onCloseDesktopWindow={desktop.closeSurface}
        onEnterMiniAvatar={
          (stage.remoteMobileAccess || stage.standalone) && !desktop.androidFloatingAvailable
            ? undefined
            : desktop.enterMiniAvatarMode
        }
        onOpenNovelChapters={novelHud ? () => modals.setNovelDrawerOpen(true) : undefined}
        onOpenPluginPage={pluginOverlay.openPluginPage}
        onOpenRuntimeMode={
          !desktop.desktopApp && canConnectRemotePc() ? () => modals.setRuntimeModeOpen(true) : undefined
        }
        onOpenWorkspace={!desktop.desktopApp ? stage.openWorkspace : undefined}
        onThemePickerOpenChange={modals.setThemePickerOpen}
        onTokenUsageOpenChange={modals.setTokenUsageOpen}
        pluginContext={{
          entityId: state.sessionId || undefined,
          entityType: "chat-session",
          extra: {
            behaviorId: viewModel.behavior?.behaviorId ?? "",
            sessionId: state.sessionId ?? "",
          },
          page: "chat-stage",
        }}
        standaloneDesktopWindow={desktop.standaloneDesktopWindow}
        status={historyReplay.activeReplay ? "replaying" : viewModel.statusText}
        themePickerOpen={modals.themePickerOpen}
        tokenUsageAvailable
        tokenUsageOpen={modals.tokenUsageOpen}
        transportMode={viewModel.transportMode}
        transportState={viewModel.transportState}
      />
      <BackgroundLayer
        hidden={!viewModel.layers.background || stage.miniAvatarActive}
        onDragStart={
          desktop.standaloneDesktopWindow && !stage.transparentBackground ? desktop.handleWindowDrag : undefined
        }
        path={viewModel.backgroundPath}
        transition={viewModel.backgroundTransition}
        transparent={stage.transparentBackground}
      />
      <ChatSoundPlayer
        ref={historyReplay.soundPlayerRef}
        voicePaused={Boolean(state.replay?.paused)}
        key={state.sessionId}
        ambientEffects={state.ambientEffects}
        bgmPath={viewModel.bgmPath}
        bgmVolume={runtime.runtimeConfig.bgmVolume}
        effectVolume={runtime.runtimeConfig.effectVolume}
        commands={state.audioCommands}
        onPlaybackSignal={dialogPlayback.handlePlaybackSignal}
      />
      <CgLayer
        hidden={!viewModel.layers.cg || stage.miniAvatarActive}
        onExit={historyReplay.exitCg}
        onSave={() => void historyReplay.saveCg()}
        path={viewModel.cgPath}
        saving={historyReplay.savingCg}
        standaloneDesktopWindow={desktop.standaloneDesktopWindow}
      />
      {!stage.miniAvatarActive ? (
        <AmbientLayer effects={state.ambientEffects ?? []} hidden={false} layer="back" />
      ) : null}
      {!stage.miniAvatarActive ? <EffectImageLayer effect={state.effectImage} /> : null}
      <SpriteLayer
        hidden={!viewModel.layers.sprites || stage.miniAvatarActive}
        onDragStart={desktop.standaloneDesktopWindow ? desktop.handleWindowDrag : undefined}
        runtimeScaleForSprite={(sprite, index) => runtimeSpriteScale(runtime.runtimeConfig, sprite, index)}
        runtimeFramingForSprite={(sprite, index) => runtimeSpriteFraming(runtime.runtimeConfig, sprite, index)}
        slotCount={stage.spriteSlotCount}
        speaker={viewModel.dialogCharacterName}
        responding={viewModel.status === "speaking" || viewModel.status === "streaming" || dialogPlayback.typingDialog}
        spriteMotions={viewModel.spriteMotions}
        thinkingCharacterName={viewModel.thinkingCharacterName}
        sprites={stage.stageSprites}
      />
      {!stage.miniAvatarActive ? (
        <AmbientLayer effects={state.ambientEffects ?? []} hidden={false} layer="front" />
      ) : null}
      <ReactionBubble
        hidden={
          stage.miniAvatarActive ||
          historyReplay.replaying ||
          viewModel.status === "streaming" ||
          viewModel.status === "speaking" ||
          dialogPlayback.typingDialog
        }
        reaction={viewModel.spriteReaction}
        slotCount={stage.spriteSlotCount}
        sprites={stage.stageSprites}
      />
      {!stage.miniAvatarActive ? <StatLayer stats={viewModel.stats} /> : null}
      {!stage.miniAvatarActive ? <StoryDebugPanel story={viewModel.story} /> : null}
      <TokenUsageLayer
        coversStage={stage.phoneLayoutActive}
        hidden={!stage.tokenUsageVisible || stage.miniAvatarActive}
        onClose={() => modals.setTokenUsageOpen(false)}
        text={viewModel.tokenUsageText}
      />
      <BusyLayer
        hidden={!viewModel.layers.busy || stage.miniAvatarActive}
        kind={viewModel.busyKind}
        text={viewModel.busyText}
      />
      <NotificationLayer
        hidden={!(viewModel.layers.notification || viewModel.watchingNotice) || stage.miniAvatarActive}
        kind={viewModel.notificationText ? viewModel.notificationKind : "error"}
        spritesVisible={viewModel.layers.sprites && stage.stageSprites.length > 0}
        text={viewModel.notificationText || viewModel.watchingNotice}
      />
    </>
  );
}
