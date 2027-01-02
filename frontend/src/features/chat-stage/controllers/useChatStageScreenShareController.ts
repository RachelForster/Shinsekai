import { useCallback, useEffect, useState } from "react";

import type { MessageKey } from "../../../shared/i18n";
import { PERCEPTION_DEFAULTS } from "../../../shared/config/perceptionDefaults";
import type { ToastPayload } from "../../../shared/ui";
import type { ChatStageState } from "../chatState";
import { useScreenShareCapture } from "../hooks/useScreenShareCapture";
import { type PerceptionPreflightMode, useScreenSharePreflight } from "../hooks/useScreenSharePreflight";
import { useVideoCallCapture } from "../hooks/useVideoCallCapture";

export interface UseChatStageScreenShareControllerOptions {
  characterAudioPlaying: boolean;
  onBeforeStartVideoCall?: () => void;
  perception: ChatStageState["perception"];
  perceptionCaptureRequestSeq?: number;
  sessionClosed: boolean;
  showToast: (options: ToastPayload) => void;
  t: (key: MessageKey, values?: Record<string, string | number>) => string;
}

export function useChatStageScreenShareController({
  characterAudioPlaying,
  onBeforeStartVideoCall,
  perception,
  perceptionCaptureRequestSeq,
  sessionClosed,
  showToast,
  t,
}: UseChatStageScreenShareControllerOptions) {
  const [screenSettingsOpen, setScreenSettingsOpen] = useState(false);
  const [screenSharePreflightOpen, setScreenSharePreflightOpen] = useState(false);
  const [preflightMode, setPreflightMode] = useState<PerceptionPreflightMode>("screen_share");
  const [videoCallChatExpanded, setVideoCallChatExpanded] = useState(false);

  const {
    capturePaused,
    changeOcrScope,
    ocrScope,
    playbackAudio,
    setCapturePaused,
    sharing: screenSharing,
    startSharing: startScreenShare,
    stream: screenShareStream,
    starting: screenShareStarting,
    stopSharing: stopScreenShare,
  } = useScreenShareCapture({
    captureRequestSeq: perceptionCaptureRequestSeq,
    captureIntervalSec: perception?.captureIntervalSec ?? PERCEPTION_DEFAULTS.captureIntervalSec,
    diffThreshold: perception?.diffThreshold ?? PERCEPTION_DEFAULTS.diffThreshold,
    frameMaxSide: perception?.frameMaxSide ?? PERCEPTION_DEFAULTS.frameMaxSide,
    ocrIntervalSec: perception?.ocrIntervalSec ?? PERCEPTION_DEFAULTS.ocrIntervalSec,
    ocrEnabled: perception?.ocrEnabled ?? false,
    proactiveEnabled: perception?.proactiveEnabled ?? true,
    playbackAudioSettings: perception?.screenPlaybackAudioSettings,
    characterAudioPlaying,
    onBlackScreen: () => {
      showToast({ kind: "info", title: t("chat.perception.blackFrame") });
    },
    onError: (error, unsupported) => {
      showToast({
        kind: "error",
        message: unsupported
          ? t("chat.perception.shareUnsupported")
          : error instanceof Error
            ? error.message
            : undefined,
        title: t("chat.perception.shareFailed"),
      });
    },
    onFrameError: () => {
      showToast({ kind: "error", title: t("chat.perception.frameUploadFailed") });
    },
    onStarted: () => {
      showToast({ kind: "info", title: t("chat.perception.shareStarted") });
    },
    onStopped: () => {
      showToast({ kind: "info", title: t("chat.perception.shareStopped") });
    },
    sessionClosed,
  });

  const videoCall = useVideoCallCapture({
    captureIntervalSec: perception?.captureIntervalSec ?? 0.8,
    captureRequestSeq: perceptionCaptureRequestSeq,
    diffThreshold: perception?.diffThreshold ?? PERCEPTION_DEFAULTS.diffThreshold,
    frameMaxSide: perception?.frameMaxSide ?? PERCEPTION_DEFAULTS.frameMaxSide,
    onError: (messageKey) => {
      showToast({
        kind: "error",
        message: t(messageKey),
        title: t("chat.videoCall.failed"),
      });
    },
    onFrameError: () => {
      showToast({ kind: "error", title: t("chat.perception.frameUploadFailed") });
    },
    onStarted: () => {
      showToast({ kind: "info", title: t("chat.videoCall.started") });
    },
    onStopped: () => {
      showToast({ kind: "info", title: t("chat.videoCall.stopped") });
    },
    sessionClosed,
  });

  const handlePreflightProceed = useCallback(
    async (requestedMode?: PerceptionPreflightMode) => {
      const targetMode = requestedMode ?? preflightMode;
      if (targetMode === "video_call") {
        onBeforeStartVideoCall?.();
        if (screenSharing) {
          stopScreenShare();
        }
        await videoCall.startCall();
        return;
      }
      if (videoCall.active) {
        videoCall.stopCall();
      }
      await startScreenShare();
    },
    [onBeforeStartVideoCall, preflightMode, screenSharing, startScreenShare, stopScreenShare, videoCall],
  );

  const screenSharePreflight = useScreenSharePreflight({
    mode: preflightMode,
    open: screenSharePreflightOpen,
    onOpenChange: setScreenSharePreflightOpen,
    onStartSharing: handlePreflightProceed,
    screenSharing: preflightMode === "video_call" ? videoCall.active : screenSharing,
    screenShareStarting: preflightMode === "video_call" ? videoCall.starting : screenShareStarting,
    sessionClosed,
  });

  const openScreenSharePreflight = screenSharePreflight.openAndCheck;
  const handleToggleScreenShare = useCallback(() => {
    if (screenSharing) {
      stopScreenShare();
      return;
    }
    if (videoCall.active) {
      videoCall.stopCall();
    }
    setPreflightMode("screen_share");
    void openScreenSharePreflight("screen_share");
  }, [openScreenSharePreflight, screenSharing, stopScreenShare, videoCall]);

  const handleToggleVideoCall = useCallback(() => {
    if (videoCall.active) {
      videoCall.stopCall();
      return;
    }
    onBeforeStartVideoCall?.();
    if (screenSharing) {
      stopScreenShare();
    }
    setPreflightMode("video_call");
    void openScreenSharePreflight("video_call");
  }, [onBeforeStartVideoCall, openScreenSharePreflight, screenSharing, stopScreenShare, videoCall]);

  useEffect(() => {
    if (!screenSharing) setScreenSettingsOpen(false);
  }, [screenSharing]);

  useEffect(() => {
    if (!videoCall.active) setVideoCallChatExpanded(false);
  }, [videoCall.active]);

  return {
    capturePaused,
    changeOcrScope,
    handleToggleScreenShare,
    handleToggleVideoCall,
    ocrScope,
    playbackAudio,
    preflightMode,
    screenSettingsOpen,
    screenSharePreflight,
    screenSharePreflightOpen,
    screenShareStarting,
    screenShareStream,
    screenSharing,
    setCapturePaused,
    setScreenSettingsOpen,
    setScreenSharePreflightOpen,
    setVideoCallChatExpanded,
    videoCall,
    videoCallChatExpanded,
  };
}
