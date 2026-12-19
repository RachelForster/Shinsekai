import type { ReactNode } from "react";

import type { TranslateFn } from "../../../shared/i18n";
import { canConnectRemotePc } from "../../../shared/platform/runtimeTarget";
import {
  AmbientLayer,
  BackgroundLayer,
  BusyLayer,
  CgLayer,
  EffectImageLayer,
  NotificationLayer,
  SpriteLayer,
  StatLayer,
  TokenUsageLayer,
} from "../components/StageLayers";
import { parseNovelHud } from "../components/NovelChapterDrawer";
import { ReactionBubble } from "../components/ReactionBubble";
import { TopStageTools } from "../components/TopStageTools";
import type { ChatStagePageController } from "../controllers/useChatStagePageController";
import { runtimeSpriteFraming, runtimeSpriteScale } from "../runtimeConfig";
import { TaskCardLayer } from "../task-cards/TaskCardLayer";
import { StageScrimLayer } from "./StageScrimLayer";
import type { StageLayerDefinition } from "./types";

export interface BuiltinSceneLayerOptions {
  layerManager?: ReactNode;
  layerManagerOpen?: boolean;
  t: TranslateFn;
}

export function buildBuiltinSceneLayers(
  controller: ChatStagePageController,
  { layerManager, layerManagerOpen = false, t }: BuiltinSceneLayerOptions,
): StageLayerDefinition[] {
  const { desktop, dialogPlayback, historyReplay, modals, pluginOverlay, runtime, stage, state, viewModel } =
    controller;
  const novelHud = parseNovelHud(viewModel.behavior);

  return [
    {
      builtinId: "background",
      id: "builtin:background",
      keepMountedWhenHidden: true,
      order: 50,
      pointerMode: "hitbox",
      render: ({ hidden }) => (
        <BackgroundLayer
          hidden={hidden}
          onDragStart={
            desktop.standaloneDesktopWindow && !stage.transparentBackground ? desktop.handleWindowDrag : undefined
          }
          path={viewModel.backgroundPath}
          transition={viewModel.backgroundTransition}
          transparent={stage.transparentBackground}
        />
      ),
      slot: "backdrop",
      source: "builtin",
      visible: ({ miniAvatarActive }) => viewModel.layers.background && !miniAvatarActive,
    },
    {
      builtinId: "cg",
      id: "builtin:cg",
      keepMountedWhenHidden: true,
      order: 50,
      pointerMode: "none",
      render: ({ hidden }) => <CgLayer hidden={hidden} path={viewModel.cgPath} renderMode="media" />,
      slot: "cg",
      source: "builtin",
      visible: ({ miniAvatarActive }) => viewModel.layers.cg && !miniAvatarActive,
    },
    {
      builtinId: "ambient-back",
      id: "builtin:ambient-back",
      modes: { miniAvatar: false },
      order: 50,
      pointerMode: "none",
      render: ({ hidden }) => <AmbientLayer effects={state.ambientEffects ?? []} hidden={hidden} layer="back" />,
      slot: "underlay",
      source: "builtin",
      visible: ({ miniAvatarActive }) => !miniAvatarActive && (state.ambientEffects?.length ?? 0) > 0,
    },
    {
      builtinId: "sprites",
      id: "builtin:sprites",
      keepMountedWhenHidden: true,
      order: 50,
      pointerMode: "hitbox",
      render: ({ hidden }) => (
        <SpriteLayer
          hidden={hidden}
          onDragStart={desktop.standaloneDesktopWindow ? desktop.handleWindowDrag : undefined}
          responding={
            viewModel.status === "speaking" || viewModel.status === "streaming" || dialogPlayback.typingDialog
          }
          runtimeFramingForSprite={(sprite, index) => runtimeSpriteFraming(runtime.runtimeConfig, sprite, index)}
          runtimeScaleForSprite={(sprite, index) => runtimeSpriteScale(runtime.runtimeConfig, sprite, index)}
          slotCount={stage.spriteSlotCount}
          speaker={viewModel.dialogCharacterName}
          spriteMotions={viewModel.spriteMotions}
          sprites={stage.stageSprites}
          thinkingCharacterName={viewModel.thinkingCharacterName}
        />
      ),
      slot: "scene",
      source: "builtin",
      visible: ({ miniAvatarActive }) => viewModel.layers.sprites && !miniAvatarActive,
    },
    {
      builtinId: "ambient-front",
      id: "builtin:ambient-front",
      modes: { miniAvatar: false },
      order: 20,
      pointerMode: "none",
      render: ({ hidden }) => <AmbientLayer effects={state.ambientEffects ?? []} hidden={hidden} layer="front" />,
      slot: "midground",
      source: "builtin",
      visible: ({ miniAvatarActive }) => !miniAvatarActive && (state.ambientEffects?.length ?? 0) > 0,
    },
    {
      builtinId: "scrim",
      id: "builtin:scrim",
      modes: { miniAvatar: false },
      order: 80,
      pointerMode: "none",
      render: ({ hidden }) => <StageScrimLayer hidden={hidden} />,
      slot: "midground",
      source: "builtin",
      visible: ({ miniAvatarActive }) => !miniAvatarActive && !stage.transparentBackground,
    },
    {
      builtinId: "busy",
      id: "builtin:busy",
      modes: { miniAvatar: false },
      order: 10,
      pointerMode: "hitbox",
      render: ({ hidden }) => <BusyLayer hidden={hidden} kind={viewModel.busyKind} text={viewModel.busyText} />,
      slot: "hud",
      source: "builtin",
      visible: ({ miniAvatarActive }) => viewModel.layers.busy && !miniAvatarActive && Boolean(viewModel.busyText),
    },
    {
      builtinId: "notification",
      id: "builtin:notification",
      modes: { miniAvatar: false },
      order: 20,
      pointerMode: "hitbox",
      render: ({ hidden }) => (
        <NotificationLayer
          hidden={hidden}
          kind={viewModel.notificationKind}
          spritesVisible={viewModel.layers.sprites && stage.stageSprites.length > 0}
          text={viewModel.notificationText}
        />
      ),
      slot: "hud",
      source: "builtin",
      visible: ({ miniAvatarActive }) =>
        viewModel.layers.notification && !miniAvatarActive && Boolean(viewModel.notificationText),
    },
    {
      builtinId: "stats",
      id: "builtin:stats",
      modes: { miniAvatar: false },
      order: 30,
      pointerMode: "none",
      render: () => <StatLayer stats={viewModel.stats} />,
      slot: "hud",
      source: "builtin",
      visible: ({ miniAvatarActive }) => !miniAvatarActive && viewModel.stats.length > 0,
    },
    {
      builtinId: "token-usage",
      id: "builtin:token-usage",
      modes: { miniAvatar: false },
      order: 40,
      pointerMode: "hitbox",
      render: ({ hidden }) => (
        <TokenUsageLayer
          hidden={hidden}
          onClose={() => modals.setTokenUsageOpen(false)}
          text={viewModel.tokenUsageText}
        />
      ),
      slot: "hud",
      source: "builtin",
      visible: ({ miniAvatarActive }) => stage.tokenUsageVisible && !miniAvatarActive,
    },
    {
      builtinId: "reaction-bubble",
      id: "builtin:reaction-bubble",
      modes: { miniAvatar: false, replay: false },
      order: 50,
      pointerMode: "none",
      render: ({ hidden }) => (
        <ReactionBubble
          hidden={hidden}
          reaction={viewModel.spriteReaction}
          slotCount={stage.spriteSlotCount}
          sprites={stage.stageSprites}
        />
      ),
      slot: "hud",
      source: "builtin",
      visible: ({ miniAvatarActive, replayActive }) =>
        !miniAvatarActive &&
        !replayActive &&
        viewModel.status !== "streaming" &&
        viewModel.status !== "speaking" &&
        !dialogPlayback.typingDialog &&
        Boolean(viewModel.spriteReaction?.text),
    },
    {
      builtinId: "effect-image",
      id: "builtin:effect-image",
      modes: { miniAvatar: false },
      order: 60,
      pointerMode: "none",
      render: () => <EffectImageLayer effect={state.effectImage} />,
      slot: "hud",
      source: "builtin",
      visible: ({ miniAvatarActive }) => !miniAvatarActive && Boolean(state.effectImage?.url),
    },
    {
      // Above the dialog and the controls, so a confirmation stays clickable where they overlap.
      builtinId: "task-cards",
      id: "builtin:task-cards",
      modes: { miniAvatar: false, replay: false },
      order: 70,
      pointerMode: "hitbox",
      render: () => <TaskCardLayer />,
      slot: "hud",
      source: "builtin",
      visible: ({ miniAvatarActive, replayActive }) => !miniAvatarActive && !replayActive,
    },
    {
      builtinId: "top-tools",
      id: "builtin:top-tools",
      modes: { miniAvatar: false },
      order: 20,
      pointerMode: "hitbox",
      render: ({ hidden }) => (
        <TopStageTools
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
      ),
      slot: "chrome",
      source: "builtin",
      visible: ({ miniAvatarActive }) => viewModel.layers.toolbar && !miniAvatarActive,
    },
    {
      builtinId: "cg-controls",
      id: "builtin:cg-controls",
      modes: { miniAvatar: false },
      order: 30,
      pointerMode: "hitbox",
      render: ({ hidden }) => (
        <CgLayer
          hidden={hidden}
          onExit={historyReplay.exitCg}
          onSave={() => void historyReplay.saveCg()}
          path={viewModel.cgPath}
          renderMode="controls"
          saving={historyReplay.savingCg}
          standaloneDesktopWindow={desktop.standaloneDesktopWindow}
        />
      ),
      slot: "chrome",
      source: "builtin",
      visible: ({ miniAvatarActive }) => viewModel.layers.cg && !miniAvatarActive,
    },
  ];
}
