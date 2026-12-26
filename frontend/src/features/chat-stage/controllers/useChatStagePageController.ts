import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { isTauriDesktop } from "../../../shared/desktop/desktopApi";
import { useI18n } from "../../../shared/i18n";
import {
  getRuntimeTarget,
  isDesktopOnlyFeaturesHidden,
  isStandaloneRuntimeActive,
  RUNTIME_MODE_CHANGE_EVENT,
} from "../../../shared/platform/runtimeTarget";
import type { ChatWindowTopBarPolicy } from "../../../shared/platform/types";
import { useToast } from "../../../shared/ui";
import { buildChatStageViewModel, chatStageReducer } from "../chatState";
import { isRemoteMobileAccessPage } from "../chatStageUtils";
import { resolveChatWindowTopBarVisibility } from "../components/ChatWindowTopBarSlot";
import {
  isMobileStageViewport,
  MOBILE_STAGE_MAX_WIDTH,
  resolveChatStageSpriteSlotCount,
  resolveStageAutoScale,
  shouldApplyVnDialogAdaptation,
} from "../dialogViewportLayout";
import { useAgentWorkWindow } from "../hooks/useAgentWorkWindow";
import { useAndroidFloatingSync } from "../hooks/useAndroidFloatingSync";
import { useChatStageCommands } from "../hooks/useChatStageCommands";
import { useStageDockMetrics } from "../hooks/useStageDockMetrics";
import { useStageRailMetrics } from "../hooks/useStageRailMetrics";
import { useStageTier } from "../hooks/useStageTier";
import { useStageViewport } from "../hooks/useStageViewport";
import type { StageLayerDefinition } from "../layers/types";
import { chatStageRuntimeStyle } from "../runtimeConfig";
import {
  CHAT_STAGE_MOBILE_SPRITE_SLOT_COUNT,
  CHAT_STAGE_SPRITE_SLOT_COUNT,
  limitChatStageSpritesToSlots,
} from "../state/sprites";
import { initialChatStageState } from "./chatStageRouteState";
import { useChatStageAttachmentsController } from "./useChatStageAttachmentsController";
import { useChatStageCaptureModalsController } from "./useChatStageCaptureModalsController";
import { useChatStageComposerController } from "./useChatStageComposerController";
import { useChatStageDesktopWindowController } from "./useChatStageDesktopWindowController";
import { useChatStageDialogPlaybackController } from "./useChatStageDialogPlaybackController";
import { useChatStageHistoryReplayController } from "./useChatStageHistoryReplayController";
import { useChatStageLayerComposition } from "./useChatStageLayerComposition";
import { useChatStageMicStreamController } from "./useChatStageMicStreamController";
import { useChatStagePluginOverlayController } from "./useChatStagePluginOverlayController";
import { useChatStageRuntimeConfigController } from "./useChatStageRuntimeConfigController";
import { useChatStageScreenShareController } from "./useChatStageScreenShareController";

export interface UseChatStagePageControllerOptions {
  registeredExtraLayers?: readonly StageLayerDefinition[];
  windowTopBar?: ChatWindowTopBarPolicy;
}

export function useChatStagePageController(options?: UseChatStagePageControllerOptions) {
  const registeredExtraLayers = options?.registeredExtraLayers ?? [];
  const location = useLocation();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { t } = useI18n();
  const [state, dispatch] = useReducer(chatStageReducer, location.state, initialChatStageState);
  const viewModel = useMemo(() => buildChatStageViewModel(state, t), [state, t]);

  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [conversationEditorOpen, setConversationEditorOpen] = useState(false);
  const [novelDrawerOpen, setNovelDrawerOpen] = useState(false);
  const [runtimeModeOpen, setRuntimeModeOpen] = useState(false);
  const [dialogControlsLocked, setDialogControlsLocked] = useState(false);
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  const [tokenUsageOpen, setTokenUsageOpen] = useState(false);
  const agentWork = useAgentWorkWindow();
  const [toolbarConfigOpen, setToolbarConfigOpen] = useState(false);
  const dialogToolbarLayerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLElement>(null);
  const stageViewport = useStageViewport(stageRef);
  useStageDockMetrics(stageRef);
  useStageRailMetrics(stageRef);

  const remoteMobileAccess = isRemoteMobileAccessPage();
  const [standalone, setStandalone] = useState(() => isDesktopOnlyFeaturesHidden());
  const [standaloneRuntime, setStandaloneRuntime] = useState(() => isStandaloneRuntimeActive());
  const mobileTarget = getRuntimeTarget() === "mobile";
  useEffect(() => {
    const updateStandalone = () => {
      setStandalone(isDesktopOnlyFeaturesHidden());
      setStandaloneRuntime(isStandaloneRuntimeActive());
    };
    window.addEventListener(RUNTIME_MODE_CHANGE_EVENT, updateStandalone);
    window.addEventListener("storage", updateStandalone);
    return () => {
      window.removeEventListener(RUNTIME_MODE_CHANGE_EVENT, updateStandalone);
      window.removeEventListener("storage", updateStandalone);
    };
  }, []);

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

  const micStream = useChatStageMicStreamController({
    baseSendCommand: commands.sendCommand,
    remoteMobileAccess,
    showToast,
    state,
    t,
  });

  // Which of a theme's per-tier settings apply: the phone layout, or the stage's size tier.
  const sizeTier = useStageTier(stageViewport);
  const themeTier = !standaloneDesktopWindow && isMobileStageViewport(stageViewport) ? "phone" : sizeTier;
  const runtime = useChatStageRuntimeConfigController({
    sendCommand: micStream.sendCommand,
    themeTier,
  });

  const historyReplay = useChatStageHistoryReplayController({
    dispatch,
    refreshHistory: commands.refreshHistory,
    sendCommand: micStream.sendCommand,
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
    sendCommand: micStream.sendCommand,
  });

  const screenShare = useChatStageScreenShareController({
    characterAudioPlaying: viewModel.status === "speaking" || viewModel.status === "replaying",
    onBeforeStartVideoCall: () => {
      runtime.setRuntimeConfig((current) => (current.miniAvatarMode ? { ...current, miniAvatarMode: false } : current));
    },
    perception: state.perception,
    perceptionCaptureRequestSeq: state.perceptionCaptureRequestSeq,
    sessionClosed: Boolean(state.sessionClosedReason),
    showToast,
    t,
  });

  const miniAvatarActive =
    runtime.runtimeConfig.miniAvatarMode && !historyReplay.activeReplay && !state.replay && !remoteMobileAccess;
  const activeStageViewport = miniAvatarActive ? null : stageViewport;
  const spriteSlotCount = resolveChatStageSpriteSlotCount({
    remoteMobileAccess,
    runtimeTarget: getRuntimeTarget(),
    // The standalone desktop window keeps the desktop layout however narrow the user makes it.
    viewport: standaloneDesktopWindow ? null : activeStageViewport,
  });
  const stageTier = useStageTier(activeStageViewport);
  const desktopDockActive =
    !miniAvatarActive && (standaloneDesktopWindow || stageViewport.width > MOBILE_STAGE_MAX_WIDTH);
  // The phone layout (app/shell/mobile-chat-stage*.css) follows the stage's own width, not the window's.
  const phoneLayoutActive = !miniAvatarActive && !standaloneDesktopWindow && isMobileStageViewport(stageViewport);
  const mobileStageActive = !miniAvatarActive && spriteSlotCount === CHAT_STAGE_MOBILE_SPRITE_SLOT_COUNT;
  const stageSprites = useMemo(
    () =>
      spriteSlotCount < CHAT_STAGE_SPRITE_SLOT_COUNT
        ? limitChatStageSpritesToSlots(
            viewModel.sprites,
            spriteSlotCount,
            viewModel.thinkingCharacterName ?? viewModel.dialogCharacterName,
          )
        : viewModel.sprites,
    [spriteSlotCount, viewModel.dialogCharacterName, viewModel.sprites, viewModel.thinkingCharacterName],
  );
  useAndroidFloatingSync({
    dialogCharacterName: viewModel.dialogCharacterName,
    dialogText: viewModel.dialogText,
    sprites: stageSprites.length ? stageSprites : viewModel.sprites,
  });
  const {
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
  } = useChatStageLayerComposition({
    activeReplay: historyReplay.activeReplay,
    behavior: state.behavior,
    miniAvatarActive,
    pluginOverlay,
    registeredExtraLayers,
    replayState: state.replay,
    sessionId: state.sessionId,
    stageSprites,
    viewModel,
  });

  const transparentBackground = miniAvatarActive || (!viewModel.backgroundPath?.trim() && !opaqueFullSurface);
  const windowTopBar = useMemo(
    () =>
      resolveChatWindowTopBarVisibility({
        behaviorPolicy: viewModel.behavior?.stagePolicy?.windowTopbar,
        hostOverride: options?.windowTopBar,
        miniAvatarActive,
        standaloneDesktopWindow,
        transparentBackground,
      }),
    [
      miniAvatarActive,
      options?.windowTopBar,
      standaloneDesktopWindow,
      transparentBackground,
      viewModel.behavior?.stagePolicy?.windowTopbar,
    ],
  );
  // The cost page has figures of its own, so it opens even before a context-token line arrives.
  const tokenUsageVisible = tokenUsageOpen;
  const attachments = useChatStageAttachmentsController({
    dispatch,
    inputAttachments: state.inputAttachments,
    showToast,
    t,
  });
  const captureModals = useChatStageCaptureModalsController({
    ensureAttachmentSlotAvailable: attachments.ensureAttachmentSlotAvailable,
    getExternalScreenStream: () => (screenShare.screenSharing ? screenShare.screenShareStream : null),
    handleDropFiles: attachments.handleDropFiles,
    sessionClosedReason: state.sessionClosedReason,
  });
  const modalOpen =
    historyReplay.activeReplay != null ||
    state.replay != null ||
    captureModals.anyCaptureModalOpen ||
    conversationEditorOpen ||
    novelDrawerOpen ||
    modalBlocking ||
    themePickerOpen ||
    screenShare.screenSettingsOpen ||
    screenShare.screenSharePreflightOpen ||
    historyReplay.historyExport != null ||
    historyReplay.historyVnExportOpen ||
    confirmClearHistory ||
    historyReplay.confirmRevertUserIndex != null;
  // History and UI settings are non-modal floating panels: stage shortcuts, hold-to-talk and
  // auto-advance keep working while they are open; only desktop click-through pauses for them.
  // The VN export opened from History is a real modal, so it counts as blocking above.
  const floatingPanelOpen = toolbarConfigOpen || historyReplay.historyDialogOpen;
  const dialogSurfaceVisible =
    Boolean(historyReplay.activeReplay) || viewModel.layers.dialog || viewModel.layers.options;

  const dialogPlayback = useChatStageDialogPlaybackController({
    activeReplay: historyReplay.activeReplay,
    auto: runtime.runtimeConfig.auto,
    dialogTextDirection: runtime.dialogTextDirection,
    dispatch,
    exitCg: historyReplay.exitCg,
    longPressTalk: runtime.runtimeConfig.longPressTalk,
    miniAvatarActive,
    modalOpen,
    onPluginBehaviorEvent: pluginOverlay.emitBehaviorEvent,
    onPluginBehaviorSessionReset: pluginOverlay.resetPendingBehaviorEvents,
    sendCommand: micStream.sendCommand,
    state,
    t,
    toggleAuto: runtime.toggleAuto,
    typewriterCps: runtime.typewriterCps,
    viewModel,
  });

  const composer = useChatStageComposerController({
    activeReplay: historyReplay.activeReplay,
    dispatch,
    hasPendingUploads: attachments.hasPendingUploads,
    modalOpen,
    sendCommand: micStream.sendCommand,
    showDialogImmediately: dialogPlayback.showDialogImmediately,
    showToast,
    stageRef,
    state,
    t,
    typingDialog: dialogPlayback.typingDialog,
    viewModel,
  });

  const { setHistoryDialogOpen } = historyReplay;
  const { setScreenSettingsOpen, setScreenSharePreflightOpen } = screenShare;
  const { closeAllCaptureModals } = captureModals;
  const closeModalsForMiniAvatar = useCallback(() => {
    setThemePickerOpen(false);
    setTokenUsageOpen(false);
    setToolbarConfigOpen(false);
    setLayerManagerOpen(false);
    setHistoryDialogOpen(false);
    setScreenSettingsOpen(false);
    setScreenSharePreflightOpen(false);
    closeAllCaptureModals();
    setNovelDrawerOpen(false);
    setConversationEditorOpen(false);
  }, [closeAllCaptureModals, setHistoryDialogOpen, setScreenSettingsOpen, setScreenSharePreflightOpen]);

  const desktop = useChatStageDesktopWindowController({
    activeReplay: historyReplay.activeReplay,
    alwaysOnTop: runtime.runtimeConfig.alwaysOnTop,
    cgVisible: viewModel.layers.cg,
    desktopApp,
    miniAvatarActive,
    modalOpen: modalOpen || floatingPanelOpen,
    navigate,
    onBeforeEnterMiniAvatar: closeModalsForMiniAvatar,
    remoteMobileAccess,
    setRuntimeConfig: runtime.setRuntimeConfig,
    standaloneDesktopWindow,
    state,
    transparentBackground,
  });

  const vnDialogActive = shouldApplyVnDialogAdaptation(activeStageViewport);
  // Only the standalone desktop window scales with its own size; embedded and phone stages keep their layouts.
  const stageAutoScale = standaloneDesktopWindow ? resolveStageAutoScale(activeStageViewport) : 1;
  const stageStyle = useMemo(
    () =>
      chatStageRuntimeStyle(
        runtime.runtimeConfig,
        runtime.themeStyle,
        runtime.mainThemeColor,
        activeStageViewport,
        stageAutoScale,
      ),
    [activeStageViewport, runtime.mainThemeColor, runtime.runtimeConfig, runtime.themeStyle, stageAutoScale],
  );

  useEffect(() => {
    if (!viewModel.layers.dialog) {
      setToolbarConfigOpen(false);
    }
  }, [viewModel.layers.dialog]);

  useEffect(() => {
    if (managedPluginLayers.length === 0) {
      setLayerManagerOpen(false);
    }
  }, [managedPluginLayers.length]);

  useLayoutEffect(() => {
    const toolbar = dialogToolbarLayerRef.current;
    const stage = composer.stageRef.current ?? toolbar?.closest<HTMLElement>(".chat-stage") ?? null;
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
    composer.stageRef,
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

  const handleStageSurfaceChange = useCallback((_embedded: boolean) => undefined, []);
  const wrappedCommands = useMemo(
    () => ({ ...commands, sendCommand: micStream.sendCommand }),
    [commands, micStream.sendCommand],
  );

  return {
    attachments,
    commands: wrappedCommands,
    composer,
    desktop,
    dialogPlayback,
    historyReplay,
    layers: {
      handleLayerError,
      layerManagerOpen,
      managedPluginLayers,
      nonBuiltinLayers,
      resolveCtx,
      setLayerManagerOpen,
    },
    modals: {
      agentWork,
      cameraCaptureOpen: captureModals.cameraCaptureOpen,
      closeCameraCapture: captureModals.closeCameraCapture,
      closeScreenshotCapture: captureModals.closeScreenshotCapture,
      confirmClearHistory,
      conversationEditorOpen,
      dialogControlsLocked,
      handleCapturedPhoto: captureModals.handleCapturedPhoto,
      handleCapturedScreenshot: captureModals.handleCapturedScreenshot,
      initialScreenshotCapture: captureModals.initialScreenshotCapture,
      novelDrawerOpen,
      openCameraCapture: captureModals.openCameraCapture,
      openScreenshotCapture: captureModals.openScreenshotCapture,
      runtimeModeOpen,
      screenshotCaptureOpen: captureModals.screenshotCaptureOpen,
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
      miniAvatarActive,
      desktopDockActive,
      mobileStageActive,
      mobileTarget,
      modalOpen,
      openWorkspace,
      phoneLayoutActive,
      pluginStageEmbedded,
      remoteMobileAccess,
      replayDisabled,
      spriteSlotCount,
      stageTier,
      stageSprites,
      stageStyle,
      standalone,
      standaloneRuntime,
      statsVisible,
      tokenUsageVisible,
      transparentBackground,
      vnDialogActive,
      windowTopBarSource: windowTopBar.source,
      windowTopBarVisible: windowTopBar.visible,
    },
    state,
    viewModel,
  };
}

export type ChatStagePageController = ReturnType<typeof useChatStagePageController>;
