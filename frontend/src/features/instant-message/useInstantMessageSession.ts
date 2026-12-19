import { useCallback, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";

import { imThreadDetailQueryKey, rerollImLastTurn, sendImMessage } from "../../entities/im/repository";
import { useI18n } from "../../shared/i18n";
import type { ImAttachment, ImMessage, ImThreadDetail, ImVoiceFrequency } from "../../shared/platform/types";
import { useToast } from "../../shared/ui";
import { buildImTimelineItems, type OptimisticImMessage } from "./messageModel";
import type { ImControllerContext, ImPopoverId, ImSendKeyMode } from "./types";
import { useImAttachmentDraft } from "./useImAttachmentDraft";
import { useImMediaActions } from "./useImMediaActions";
import { useImOutfitState } from "./useImOutfitState";
import { useImSessionLifecycle } from "./useImSessionLifecycle";
import { useVoiceClipPlayer } from "./useVoiceClipPlayer";

const SEND_KEY_STORAGE_KEY = "shinsekai.im.sendKeyMode";

function readInitialSendKeyMode(): ImSendKeyMode {
  try {
    return window.localStorage.getItem(SEND_KEY_STORAGE_KEY) === "ctrl-enter" ? "ctrl-enter" : "enter";
  } catch {
    return "enter";
  }
}

export interface UseInstantMessageSessionOptions {
  initialCreateTitle?: string;
}

export function useInstantMessageSession({ initialCreateTitle = "" }: UseInstantMessageSessionOptions = {}) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const client = useQueryClient();
  const navigate = useNavigate();

  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [optimisticPending, setOptimisticPending] = useState<OptimisticImMessage | null>(null);
  const [recentInputs, setRecentInputs] = useState<string[]>([]);
  const [sendKeyMode, setSendKeyModeState] = useState<ImSendKeyMode>(readInitialSendKeyMode);
  const [openPopover, setOpenPopover] = useState<ImPopoverId | null>(null);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [quickCreateTitle, setQuickCreateTitle] = useState(initialCreateTitle);
  const [threadSettingsOpen, setThreadSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [callMinimized, setCallMinimized] = useState(false);
  const [callSubtitle, setCallSubtitle] = useState<{ speaker: string; text: string } | null>(null);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [confirmRevertSeq, setConfirmRevertSeq] = useState<number | null>(null);

  const voiceStopRef = useRef<() => void>(() => undefined);
  const setAttachmentsRef = useRef<Dispatch<SetStateAction<ImAttachment[]>>>(() => undefined);
  const callPlayRef = useRef<(voiceId: string, url?: string) => Promise<void>>(async () => undefined);
  const sendDirectFromAsrRef = useRef<(text: string) => void>(() => undefined);

  const handleStopMediaOnHangup = useCallback(() => {
    voiceStopRef.current();
    setCallSubtitle(null);
    setCallMinimized(false);
  }, []);

  const handleCallSpeechReply = useCallback((appended: readonly ImMessage[]) => {
    const spoken = [...appended].reverse().find((msg) => msg.role === "assistant" && msg.text.trim());
    if (spoken) {
      setCallSubtitle({ speaker: spoken.sender, text: spoken.text });
      if (spoken.voiceId && spoken.voiceUrl) {
        void callPlayRef.current(spoken.voiceId, spoken.voiceUrl);
      }
    }
  }, []);

  const media = useImMediaActions({
    onTranscribedText: (spokenText) => {
      sendDirectFromAsrRef.current(spokenText);
    },
    showToast,
    t,
  });

  const resetComposerOnSwitch = useCallback(() => {
    setDraft("");
    setAttachmentsRef.current([]);
    setOptimisticPending(null);
    setOpenPopover(null);
    setCallSubtitle(null);
  }, []);

  const lifecycle = useImSessionLifecycle({
    onCallSpeechReply: handleCallSpeechReply,
    onResetComposerOnSwitch: resetComposerOnSwitch,
    onStartVideoCamera: media.startCamera,
    onStopMediaOnHangup: () => {
      media.stopCamera();
      handleStopMediaOnHangup();
    },
    showToast,
    t,
  });

  const {
    activeContext,
    activeMessages,
    activeThread,
    appendTurnToCache,
    callState,
    characters,
    clearActiveMessages,
    hangUpCall,
    startCall,
    threads,
    triggerProactiveNow,
    updateActiveThread,
  } = lifecycle;

  const handleVoiceMarkedRead = useCallback(
    (updated: ImMessage) => {
      client.setQueryData<ImThreadDetail | undefined>(imThreadDetailQueryKey(updated.threadId), (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          messages: prev.messages.map((item) => (item.id === updated.id ? { ...item, voiceRead: true } : item)),
        };
      });
    },
    [client],
  );

  const voicePlayer = useVoiceClipPlayer({
    messages: activeMessages,
    onVoiceMarkedRead: handleVoiceMarkedRead,
    showToast,
    t,
    threadId: activeThread?.id,
  });

  voiceStopRef.current = voicePlayer.stopVoicePlayback;
  callPlayRef.current = voicePlayer.playDirectVoice;

  sendDirectFromAsrRef.current = (spokenText: string) => {
    if (callState.status === "active" && activeThread) {
      void sendMessageText(spokenText);
      return;
    }
    setDraft((current) => (current.trim() ? `${current.trim()} ${spokenText}` : spokenText));
  };

  const setSendKeyMode = useCallback((mode: ImSendKeyMode) => {
    setSendKeyModeState(mode);
    try {
      window.localStorage.setItem(SEND_KEY_STORAGE_KEY, mode);
    } catch {
      // Ignore storage errors in restricted contexts.
    }
  }, []);

  const closePopovers = useCallback(() => setOpenPopover(null), []);
  const togglePopover = useCallback((id: ImPopoverId) => {
    setOpenPopover((current) => (current === id ? null : id));
  }, []);

  const {
    attachments,
    fileInputRef,
    imageInputRef,
    onPickedFiles,
    pickAttachments,
    removeAttachment,
    setAttachments,
    uploadFiles,
    uploadingFiles,
  } = useImAttachmentDraft({
    hasActiveThread: Boolean(activeThread),
    showToast,
    t,
  });

  setAttachmentsRef.current = setAttachments;

  const {
    hasSwitchableOutfits,
    outfitCatalog,
    outfitSelections: currentOutfitSelections,
    setCharacterOutfitGroup,
  } = useImOutfitState(activeThread, characters);

  async function sendMessageText(explicitText?: string) {
    if (!activeThread || sending || uploadingFiles) return;
    const text = (explicitText ?? draft).trim();
    const attached = explicitText !== undefined ? [] : attachments.map((item) => ({ ...item }));
    if (!text && attached.length === 0) return;

    const targetThreadId = activeThread.id;
    const inCall = callState.status === "active";
    closePopovers();
    setSending(true);
    if (explicitText === undefined) {
      setDraft("");
      setAttachments([]);
    }
    if (text) {
      setRecentInputs((prev) => [text, ...prev.filter((item) => item !== text)].slice(0, 20));
    }
    setOptimisticPending({
      attachments: attached,
      createdAt: Date.now(),
      id: `opt-${Date.now().toString(36)}`,
      text,
    });

    try {
      const result = await sendImMessage(targetThreadId, {
        attachments: attached,
        ...(inCall ? { caller: callState.caller || undefined, callMode: callState.mode } : {}),
        text,
      });
      setOptimisticPending(null);
      appendTurnToCache(result.thread, result.appendedMessages, result.userMessage);
      if (result.voiceWarning) {
        showToast({ kind: "info", message: result.voiceWarning, title: t("im.header.ttsUnavailable") });
      }
      if (result.incomingCall) {
        lifecycle.handleIncomingInvite(result.incomingCall);
      } else if (inCall) {
        handleCallSpeechReply(result.appendedMessages);
      }
    } catch (error) {
      setOptimisticPending(null);
      if (explicitText === undefined) {
        setDraft(text);
        setAttachments(attached);
      }
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : undefined,
        title: t("common.operationFailed"),
      });
    } finally {
      setSending(false);
    }
  }

  const submitComposer = useCallback(async () => {
    await sendMessageText();
  }, [activeThread, attachments, callState.caller, callState.mode, callState.status, draft, sending, uploadingFiles]);

  const rerollLastTurn = useCallback(async () => {
    if (!activeThread || sending) return;
    setSending(true);
    try {
      const detail = await rerollImLastTurn(activeThread.id);
      client.setQueryData<ImThreadDetail | undefined>(imThreadDetailQueryKey(activeThread.id), (prev) => {
        if (!prev) return prev;
        const kept = [...prev.messages];
        while (kept.length > 0 && kept[kept.length - 1].role === "assistant") {
          kept.pop();
        }
        return {
          ...prev,
          messages: [...kept, ...detail.appendedMessages],
          thread: detail.thread,
        };
      });
      lifecycle.applyProactiveResult(detail);
    } catch (error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : undefined,
        title: t("common.operationFailed"),
      });
    } finally {
      setSending(false);
    }
  }, [activeThread, client, lifecycle, sending, showToast, t]);

  const handleCopyMessage = useCallback(
    (text: string) => {
      void navigator.clipboard?.writeText(text).then(
        () => showToast({ kind: "info", title: t("im.thread.copied") }),
        () => undefined,
      );
    },
    [showToast, t],
  );

  const handleCopyAllHistory = useCallback(() => {
    const serialized = activeMessages.map((msg) => `${msg.sender}: ${msg.text}`).join("\n");
    if (!serialized) return;
    void navigator.clipboard?.writeText(serialized).then(
      () => showToast({ kind: "info", title: t("im.thread.copied") }),
      () => undefined,
    );
  }, [activeMessages, showToast, t]);

  const confirmRevertHistory = useCallback(async () => {
    if (confirmRevertSeq == null) return;
    const cutoff = Math.max(0, confirmRevertSeq - 1);
    setConfirmRevertSeq(null);
    await clearActiveMessages(cutoff);
  }, [clearActiveMessages, confirmRevertSeq]);

  const filteredThreads = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return threads;
    return threads.filter(
      (item) =>
        item.title.toLowerCase().includes(query) ||
        item.templateName.toLowerCase().includes(query) ||
        item.lastPreview.toLowerCase().includes(query) ||
        item.characters.some((name) => name.toLowerCase().includes(query)),
    );
  }, [search, threads]);

  const timelineItems = useMemo(
    () =>
      activeThread
        ? buildImTimelineItems({
            characters,
            messages: activeMessages,
            optimisticPending,
            playerCharacterName: activeThread.playerCharacter,
          })
        : [],
    [activeMessages, activeThread, characters, optimisticPending],
  );

  const updateVoiceFrequency = useCallback(
    async (voiceFrequency: ImVoiceFrequency) => {
      await updateActiveThread({ voiceFrequency });
    },
    [updateActiveThread],
  );

  const controllerContext = useMemo<ImControllerContext>(
    () => ({
      acceptIncomingCall: lifecycle.acceptIncomingCall,
      activeThread,
      asrRecording: media.asrRecording,
      asrTranscribing: media.asrTranscribing,
      callState,
      closePopovers,
      context: activeContext,
      hangUpCall,
      hasSwitchableOutfits,
      messages: activeMessages,
      openHistory: () => {
        closePopovers();
        setHistoryOpen(true);
      },
      openPopover,
      openTemplateStudio: () => {
        closePopovers();
        navigate("/settings/templates");
      },
      openThreadSettings: () => {
        closePopovers();
        setThreadSettingsOpen(true);
      },
      pickAttachments,
      rerollLastTurn,
      screenShareStarting: media.screenShareStarting,
      screenShareStream: media.screenShareStream,
      screenSharing: media.screenSharing,
      sending,
      showToast,
      startCall,
      t,
      togglePopover,
      toggleScreenShare: media.toggleScreenShare,
      toggleVoiceInput: media.toggleVoiceInput,
      uploadFiles,
    }),
    [
      activeContext,
      activeMessages,
      activeThread,
      callState,
      closePopovers,
      hangUpCall,
      hasSwitchableOutfits,
      lifecycle.acceptIncomingCall,
      media.asrRecording,
      media.asrTranscribing,
      media.screenShareStarting,
      media.screenShareStream,
      media.screenSharing,
      media.toggleScreenShare,
      media.toggleVoiceInput,
      navigate,
      openPopover,
      pickAttachments,
      rerollLastTurn,
      sending,
      showToast,
      startCall,
      t,
      togglePopover,
      uploadFiles,
    ],
  );

  return {
    ...lifecycle,
    attachments,
    callMinimized,
    callSubtitle,
    clearActiveMessages,
    closePopovers,
    confirmClearHistory,
    confirmRevertHistory,
    confirmRevertSeq,
    controllerContext,
    draft,
    fileInputRef,
    filteredThreads,
    handleCopyAllHistory,
    handleCopyMessage,
    historyOpen,
    imageInputRef,
    media,
    onPickedFiles,
    openPopover,
    outfitCatalog,
    outfitSelections: currentOutfitSelections,
    quickCreateOpen,
    quickCreateTitle,
    recentInputs,
    removeAttachment,
    rerollLastTurn,
    search,
    sendKeyMode,
    sendMessageText,
    sending,
    setCallMinimized,
    setCharacterOutfitGroup,
    setConfirmClearHistory,
    setConfirmRevertSeq,
    setDraft,
    setHistoryOpen,
    setOpenPopover,
    setQuickCreateOpen,
    setQuickCreateTitle,
    setSearch,
    setSendKeyMode,
    setThreadSettingsOpen,
    submitComposer,
    threadSettingsOpen,
    timelineItems,
    triggerProactiveNow,
    updateVoiceFrequency,
    uploadFiles,
    uploadingFiles,
    voicePlayer,
  };
}

export type InstantMessageSession = ReturnType<typeof useInstantMessageSession>;
