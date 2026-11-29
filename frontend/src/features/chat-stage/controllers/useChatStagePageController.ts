import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { isTauriDesktop } from "../../../shared/desktop/desktopApi";
import { useI18n } from "../../../shared/i18n";
import {
  getRuntimeTarget,
  isStandaloneRuntimeActive,
  RUNTIME_MODE_CHANGE_EVENT,
} from "../../../shared/platform/runtimeTarget";
import { useToast } from "../../../shared/ui";
import { buildChatStageViewModel, chatStageReducer } from "../chatState";
import { isRemoteMobileAccessPage } from "../chatStageUtils";
import { shouldApplyVnDialogAdaptation } from "../dialogViewportLayout";
import { useChatStageCommands } from "../hooks/useChatStageCommands";
import { useStageViewport } from "../hooks/useStageViewport";
import { chatStageRuntimeStyle } from "../runtimeConfig";
import { limitChatStageSpritesToSlots } from "../state/sprites";
import { initialChatStageState } from "./chatStageRouteState";
import type { PluginStageMediaSnapshot } from "../components/PluginPageOverlay";
import { useChatStageAttachmentsController } from "./useChatStageAttachmentsController";
import { useChatStageComposerController } from "./useChatStageComposerController";
import { useChatStageDesktopWindowController } from "./useChatStageDesktopWindowController";
import { useChatStageDialogPlaybackController } from "./useChatStageDialogPlaybackController";
import { useChatStageHistoryReplayController } from "./useChatStageHistoryReplayController";
import { useChatStagePluginOverlayController } from "./useChatStagePluginOverlayController";
import { useChatStageRuntimeConfigController } from "./useChatStageRuntimeConfigController";
import { useChatStageScreenShareController } from "./useChatStageScreenShareController";

export function useChatStagePageController() {
  const location = useLocation();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { t } = useI18n();
  const [state, dispatch] = useReducer(chatStageReducer, location.state, initialChatStageState);
  const viewModel = useMemo(() => buildChatStageViewModel(state), [state]);

  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [conversationEditorOpen, setConversationEditorOpen] = useState(false);
  const [novelDrawerOpen, setNovelDrawerOpen] = useState(false);
  const [runtimeModeOpen, setRuntimeModeOpen] = useState(false);
  const [dialogControlsLocked, setDialogControlsLocked] = useState(false);
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  const [tokenUsageOpen, setTokenUsageOpen] = useState(false);
  const [toolbarConfigOpen, setToolbarConfigOpen] = useState(false);
  const [stageFloating, setStageFloating] = useState(false);
  const dialogToolbarLayerRef = useRef<HTMLDivElement>(null);

  const remoteMobileAccess = isRemoteMobileAccessPage();
  const [standalone, setStandalone] = useState(() => isStandaloneRuntimeActive());
  useEffect(() => {
    const updateStandalone = () => setStandalone(isStandaloneRuntimeActive());
    window.addEventListener(RUNTIME_MODE_CHANGE_EVENT, updateStandalone);
    window.addEventListener("storage", updateStandalone);
    return () => {
      window.removeEventListener(RUNTIME_MODE_CHANGE_EVENT, updateStandalone);
      window.removeEventListener("storage", updateStandalone);
    };
  }, []);

  const stageSprites = useMemo(
    () => (remoteMobileAccess ? limitChatStageSpritesToSlots(viewModel.sprites, 1) : viewModel.sprites),
    [remoteMobileAccess, viewModel.sprites],
  );
  const desktopApp = isTauriDesktop();
  const standaloneDesktopWindow = desktopApp && location.pathname === "/chat-stage";

  const commands = useChatStageCommands({
    confirmClearHistory,
    dispatch,
    operationFailedTitle: t("common.operationFailed"),
    setConfirmClearHistory,
    showToast,
    t,
  });

  const runtime = useChatStageRuntimeConfigController({
    sendCommand: commands.sendCommand,
  });

  const historyReplay = useChatStageHistoryReplayController({
    dispatch,
    refreshHistory: commands.refreshHistory,
    sendCommand: commands.sendCommand,
    setAuto: runtime.setAuto,
    showToast,
    state,
    t,
    viewModel,
  });

  const pluginOverlay = useChatStagePluginOverlayController({
    inputAttachments: state.inputAttachments,
    inputDraft: state.inputDraft,
    location,
    navigate,
    pluginPagePresentations: state.pluginPagePresentations,
    sendCommand: commands.sendCommand,
  });

  const stageOverlayKey = pluginOverlay.overlayTarget
    ? `${pluginOverlay.overlayTarget.pluginId}\0${pluginOverlay.overlayTarget.pageId}\0${pluginOverlay.overlayTarget.mode ?? ""}\0${pluginOverlay.overlayTarget.presentationId ?? ""}`
    : "";
  useEffect(() => {
    setStageFloating(false);
  }, [stageOverlayKey]);
  const pluginStageEmbedded = pluginOverlay.overlayTarget?.mode === "stage" && !stageFloating;
  const handleStageSurfaceChange = useCallback((embedded: boolean) => {
    setStageFloating(!embedded);
  }, []);

  const stageMedia: PluginStageMediaSnapshot | null = useMemo(() => {
    if (pluginOverlay.overlayTarget?.mode !== "stage") {
      return null;
    }
    const motions: Record<string, { motion: string; seq: number }> = {};
    for (const [charKey, entry] of Object.entries(viewModel.spriteMotions)) {
      motions[charKey] = { motion: entry.motion, seq: entry.seq };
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
    };
  }, [
    pluginOverlay.overlayTarget?.mode,
    pluginStageEmbedded,
    stageSprites,
    viewModel.dialogCharacterName,
    viewModel.layers.dialog,
    viewModel.layers.input,
    viewModel.spriteMotions,
    viewModel.status,
  ]);

  const screenShare = useChatStageScreenShareController({
    characterAudioPlaying: viewModel.status === "speaking" || viewModel.status === "replaying",
    perception: state.perception,
    perceptionCaptureRequestSeq: state.perceptionCaptureRequestSeq,
    sessionClosed: Boolean(state.sessionClosedReason),
    showToast,
    t,
  });

  const miniAvatarActive =
    runtime.runtimeConfig.miniAvatarMode && !historyReplay.activeReplay && !state.replay && !remoteMobileAccess;
  const transparentBackground = miniAvatarActive || !viewModel.backgroundPath;
  const statsVisible = viewModel.stats.length > 0;
  const tokenUsageVisible = tokenUsageOpen && Boolean(viewModel.tokenUsageText);
  const modalOpen =
    historyReplay.activeReplay != null ||
    state.replay != null ||
    conversationEditorOpen ||
    novelDrawerOpen ||
    (pluginOverlay.overlayTarget != null && !pluginStageEmbedded) ||
    themePickerOpen ||
    toolbarConfigOpen ||
    screenShare.screenSettingsOpen ||
    screenShare.screenSharePreflightOpen ||
    historyReplay.historyDialogOpen ||
    historyReplay.historyExport != null ||
    confirmClearHistory ||
    historyReplay.confirmRevertUserIndex != null;
  const dialogSurfaceVisible =
    Boolean(historyReplay.activeReplay) || viewModel.layers.dialog || viewModel.layers.options;

  const dialogPlayback = useChatStageDialogPlaybackController({
    activeReplay: historyReplay.activeReplay,
    auto: runtime.runtimeConfig.auto,
    dialogTextDirection: runtime.dialogTextDirection,
    dispatch,
    exitCg: historyReplay.exitCg,
    historyDialogOpen: historyReplay.historyDialogOpen,
    longPressTalk: runtime.runtimeConfig.longPressTalk,
    miniAvatarActive,
    modalOpen,
    onPluginBehaviorEvent: pluginOverlay.emitBehaviorEvent,
    onPluginBehaviorSessionReset: pluginOverlay.resetPendingBehaviorEvents,
    sendCommand: commands.sendCommand,
    state,
    t,
    toggleAuto: runtime.toggleAuto,
    typewriterCps: runtime.typewriterCps,
    viewModel,
  });

  const attachments = useChatStageAttachmentsController({
    dispatch,
    inputAttachments: state.inputAttachments,
    showToast,
    t,
  });

  const composer = useChatStageComposerController({
    activeReplay: historyReplay.activeReplay,
    dispatch,
    hasPendingUploads: attachments.hasPendingUploads,
    modalOpen,
    sendCommand: commands.sendCommand,
    showDialogImmediately: dialogPlayback.showDialogImmediately,
    showToast,
    state,
    t,
    typingDialog: dialogPlayback.typingDialog,
    viewModel,
  });

  const { setHistoryDialogOpen } = historyReplay;
  const { setScreenSettingsOpen, setScreenSharePreflightOpen } = screenShare;
  const closeModalsForMiniAvatar = useCallback(() => {
    setThemePickerOpen(false);
    setTokenUsageOpen(false);
    setToolbarConfigOpen(false);
    setHistoryDialogOpen(false);
    setScreenSettingsOpen(false);
    setScreenSharePreflightOpen(false);
    setNovelDrawerOpen(false);
    setConversationEditorOpen(false);
  }, [setHistoryDialogOpen, setScreenSettingsOpen, setScreenSharePreflightOpen]);

  const desktop = useChatStageDesktopWindowController({
    activeReplay: historyReplay.activeReplay,
    alwaysOnTop: runtime.runtimeConfig.alwaysOnTop,
    cgVisible: viewModel.layers.cg,
    desktopApp,
    miniAvatarActive,
    modalOpen,
    navigate,
    onBeforeEnterMiniAvatar: closeModalsForMiniAvatar,
    remoteMobileAccess,
    setRuntimeConfig: runtime.setRuntimeConfig,
    standaloneDesktopWindow,
    state,
    transparentBackground,
  });

  const stageViewport = useStageViewport(composer.stageRef);
  const activeStageViewport = miniAvatarActive ? null : stageViewport;
  const vnDialogActive = shouldApplyVnDialogAdaptation(activeStageViewport);
  const stageStyle = useMemo(
    () => chatStageRuntimeStyle(runtime.runtimeConfig, runtime.themeStyle, runtime.mainThemeColor, activeStageViewport),
    [activeStageViewport, runtime.mainThemeColor, runtime.runtimeConfig, runtime.themeStyle],
  );

  useEffect(() => {
    if (!viewModel.layers.dialog) {
      setToolbarConfigOpen(false);
    }
  }, [viewModel.layers.dialog]);

  useEffect(() => {
    if (!viewModel.tokenUsageText) {
      setTokenUsageOpen(false);
    }
  }, [viewModel.tokenUsageText]);

  useLayoutEffect(() => {
    const toolbar = dialogToolbarLayerRef.current;
    const stage = toolbar?.parentElement;
    if (
      !toolbar ||
      !stage ||
      !dialogSurfaceVisible ||
      miniAvatarActive ||
      historyReplay.activeReplay ||
      runtime.dialogToolbarPlacement !== "input"
    ) {
      return;
    }

    // Keep the dialog stack clear of the detached input toolbar.
    const updateClearance = () => {
      const { height } = toolbar.getBoundingClientRect();
      stage.style.setProperty(
        "--chat-dialog-toolbar-clearance",
        `calc(var(--chat-dialog-toolbar-layer-bottom) + ${height}px + var(--chat-dialog-toolbar-gap))`,
      );
    };
    updateClearance();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(updateClearance);
    observer?.observe(toolbar);
    return () => {
      observer?.disconnect();
      stage.style.removeProperty("--chat-dialog-toolbar-clearance");
    };
  }, [
    dialogSurfaceVisible,
    historyReplay.activeReplay,
    miniAvatarActive,
    runtime.dialogToolbarPlacement,
    runtime.runtimeConfig.windowScale,
    stageViewport.height,
    stageViewport.width,
  ]);

  const replayDisabled =
    Boolean(state.sessionClosedReason) ||
    ["generating", "streaming", "speaking", "initializing"].includes(viewModel.status) ||
    viewModel.asrRunning ||
    Boolean(viewModel.toolConfirmation) ||
    state.turnState.pendingCount > 0 ||
    attachments.attachmentUploadPending;

  const openWorkspace = useCallback(() => {
    navigate(getRuntimeTarget() === "toy" ? "/settings/characters" : "/settings/templates");
  }, [navigate]);

  return {
    attachments,
    commands,
    composer,
    desktop,
    dialogPlayback,
    historyReplay,
    modals: {
      confirmClearHistory,
      conversationEditorOpen,
      dialogControlsLocked,
      novelDrawerOpen,
      runtimeModeOpen,
      setConfirmClearHistory,
      setConversationEditorOpen,
      setDialogControlsLocked,
      setNovelDrawerOpen,
      setRuntimeModeOpen,
      setThemePickerOpen,
      setTokenUsageOpen,
      setToolbarConfigOpen,
      themePickerOpen,
      tokenUsageOpen,
      toolbarConfigOpen,
    },
    pluginOverlay,
    runtime,
    screenShare,
    stage: {
      dialogSurfaceVisible,
      dialogToolbarLayerRef,
      handleStageSurfaceChange,
      miniAvatarActive,
      modalOpen,
      openWorkspace,
      pluginStageEmbedded,
      remoteMobileAccess,
      replayDisabled,
      stageMedia,
      stageSprites,
      stageStyle,
      standalone,
      statsVisible,
      tokenUsageVisible,
      transparentBackground,
      vnDialogActive,
    },
    state,
    viewModel,
  };
}

export type ChatStagePageController = ReturnType<typeof useChatStagePageController>;
