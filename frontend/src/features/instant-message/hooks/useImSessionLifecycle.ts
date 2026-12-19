import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { charactersQueryKey, listCharacters } from "../../../entities/character/repository";
import {
  clearImMessages,
  createImThread,
  deleteImThread,
  getImThread,
  imThreadDetailQueryKey,
  imThreadsQueryKey,
  listImThreads,
  recordImCall,
  triggerImProactive,
  updateImThread,
  warmupImVoice,
} from "../../../entities/im/repository";
import { listTemplates, templatesQueryKey } from "../../../entities/template/repository";
import type { TranslateFn } from "../../../shared/i18n";
import { formatPlatformError } from "../../../shared/platform/errors";
import type {
  ImCallMode,
  ImCallRecordOutcome,
  ImCallState,
  ImCreateThreadInput,
  ImIncomingCallInvite,
  ImMessage,
  ImProactiveResult,
  ImThreadDetail,
  ImThreadSummary,
  ImUpdateThreadInput,
  ImWarmupResult,
} from "../../../shared/platform/types";
import type { ToastPayload } from "../../../shared/ui";
import { appendImMessagesToCache, applyImDetailUpdate, upsertImThreadSummary } from "../model/imThreadCache";
import { useImMessagePacing } from "./useImMessagePacing";

export const IDLE_CALL_STATE: ImCallState = {
  caller: "",
  mode: "voice",
  reason: "",
  status: "idle",
};

export interface UseImSessionLifecycleOptions {
  onCallSpeechReply?: (messages: readonly ImMessage[]) => void;
  onResetComposerOnSwitch?: () => void;
  onStartVideoCamera?: () => void;
  onStopMediaOnHangup?: () => void;
  showToast: (payload: ToastPayload) => void;
  t: TranslateFn;
}

export function useImSessionLifecycle({
  onCallSpeechReply,
  onResetComposerOnSwitch,
  onStartVideoCamera,
  onStopMediaOnHangup,
  showToast,
  t,
}: UseImSessionLifecycleOptions) {
  const client = useQueryClient();
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<"list" | "thread">("list");
  const [creatingThread, setCreatingThread] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [callState, setCallState] = useState<ImCallState>(IDLE_CALL_STATE);
  const [ttsWarming, setTtsWarming] = useState(false);
  const [warmupInfo, setWarmupInfo] = useState<ImWarmupResult | null>(null);

  const warmedOnceRef = useRef(false);
  const proactiveInFlightRef = useRef(false);
  const lastActivityMsRef = useRef(Date.now());

  const threadsQuery = useQuery({ queryKey: imThreadsQueryKey, queryFn: listImThreads, staleTime: 0 });
  const charactersQuery = useQuery({ queryKey: charactersQueryKey, queryFn: listCharacters });
  const templatesQuery = useQuery({ queryKey: templatesQueryKey, queryFn: listTemplates });

  const threads = useMemo(() => threadsQuery.data ?? [], [threadsQuery.data]);
  const characters = useMemo(() => charactersQuery.data ?? [], [charactersQuery.data]);
  const templates = useMemo(() => templatesQuery.data ?? [], [templatesQuery.data]);

  const activeThreadId = useMemo(() => {
    if (selectedThreadId && threads.some((item) => item.id === selectedThreadId)) {
      return selectedThreadId;
    }
    return threads[0]?.id ?? null;
  }, [selectedThreadId, threads]);

  const detailQuery = useQuery({
    enabled: Boolean(activeThreadId),
    queryFn: () => getImThread(activeThreadId!),
    queryKey: imThreadDetailQueryKey(activeThreadId ?? "__none__"),
    staleTime: 0,
  });

  const activeThread = useMemo<ImThreadSummary | null>(() => {
    if (detailQuery.data?.thread && detailQuery.data.thread.id === activeThreadId) {
      return detailQuery.data.thread;
    }
    return threads.find((item) => item.id === activeThreadId) ?? null;
  }, [activeThreadId, detailQuery.data, threads]);

  const activeContext = detailQuery.data?.thread.id === activeThreadId ? detailQuery.data.context : null;
  const activeMessages = useMemo(
    () => (detailQuery.data?.thread.id === activeThreadId ? detailQuery.data.messages : []),
    [activeThreadId, detailQuery.data],
  );

  const activeThreadIdRef = useRef<string | null>(null);
  activeThreadIdRef.current = activeThreadId;
  const callStatusRef = useRef(callState.status);
  callStatusRef.current = callState.status;

  const upsertThreadSummary = useCallback(
    (summary: ImThreadSummary) => upsertImThreadSummary(client, summary),
    [client],
  );

  const applyDetailUpdate = useCallback((detail: ImThreadDetail) => applyImDetailUpdate(client, detail), [client]);

  const appendTurnToCache = useCallback(
    (thread: ImThreadSummary, extraMessages: readonly ImMessage[], userMessage?: ImMessage | null) => {
      appendImMessagesToCache(client, thread, extraMessages, userMessage);
      lastActivityMsRef.current = Date.now();
    },
    [client],
  );

  const handleIncomingInvite = useCallback(
    (invite: ImIncomingCallInvite | null | undefined) => {
      if (!invite) return;
      setCallState({
        caller: invite.caller || activeThread?.characters[0] || activeThread?.title || "",
        mode: invite.mode === "video" ? "video" : "voice",
        reason: invite.reason || "",
        startedAtMs: Date.now(),
        status: "ringing",
      });
    },
    [activeThread?.characters, activeThread?.title],
  );

  const { cancelPending, enqueueMessages, flushPending, typingState } = useImMessagePacing({
    onIncomingInvite: handleIncomingInvite,
    onRevealMessage: (stepThread, message) => appendTurnToCache(stepThread, [message]),
    onTouchActivity: () => {
      lastActivityMsRef.current = Date.now();
    },
    onUpsertThread: upsertThreadSummary,
  });

  const deliverAssistantTurn = useCallback(
    (
      result: Pick<ImProactiveResult, "thread" | "appendedMessages" | "incomingCall">,
      options?: { immediate?: boolean },
    ) => {
      const isBackgroundThread = result.thread.id !== activeThreadIdRef.current;
      if (isBackgroundThread) {
        if (result.appendedMessages.length > 0) {
          appendTurnToCache(result.thread, result.appendedMessages);
        } else {
          upsertThreadSummary(result.thread);
        }
        return;
      }
      enqueueMessages({
        immediate: Boolean(options?.immediate || callStatusRef.current === "active"),
        incomingCall: result.incomingCall ?? null,
        messages: result.appendedMessages,
        thread: result.thread,
      });
    },
    [appendTurnToCache, enqueueMessages, upsertThreadSummary],
  );

  const triggerSilentWarmup = useCallback(async () => {
    if (warmedOnceRef.current || ttsWarming) {
      return;
    }
    setTtsWarming(true);
    try {
      const result = await warmupImVoice();
      warmedOnceRef.current = true;
      setWarmupInfo(result);
    } catch {
      // Degrade silently to text mode when TTS backend is unavailable.
    } finally {
      setTtsWarming(false);
    }
  }, [ttsWarming]);

  useEffect(() => {
    if (!activeThread) {
      return;
    }
    if (activeThread.voiceFrequency !== "off" || callState.status === "active") {
      void triggerSilentWarmup();
    }
  }, [activeThread?.id, activeThread?.voiceFrequency, callState.status, triggerSilentWarmup]);

  useEffect(() => {
    if (!activeThread) {
      return;
    }
    if (activeThread.unreadCount > 0) {
      upsertThreadSummary({ ...activeThread, unreadCount: 0 });
    }
  }, [activeThread, upsertThreadSummary]);

  const notifyError = useCallback(
    (error: unknown) => {
      showToast({
        kind: "error",
        message: formatPlatformError(error, t),
        title: t("common.operationFailed"),
      });
    },
    [showToast, t],
  );

  const selectThread = useCallback(
    (threadId: string) => {
      if (threadId === activeThreadId) {
        setMobileView("thread");
        return;
      }
      flushPending({ suppressIncomingCall: true });
      setSelectedThreadId(threadId);
      setMobileView("thread");
      lastActivityMsRef.current = Date.now();
      onResetComposerOnSwitch?.();
      if (callState.status !== "idle") {
        setCallState(IDLE_CALL_STATE);
        onStopMediaOnHangup?.();
      }
    },
    [activeThreadId, callState.status, flushPending, onResetComposerOnSwitch, onStopMediaOnHangup],
  );

  const createAndSelectThread = useCallback(
    async (input: ImCreateThreadInput) => {
      setCreatingThread(true);
      try {
        const created = await createImThread(input);
        flushPending({ suppressIncomingCall: true });
        applyDetailUpdate(created);
        setSelectedThreadId(created.thread.id);
        setMobileView("thread");
        lastActivityMsRef.current = Date.now();
        onResetComposerOnSwitch?.();
        return created;
      } catch (error) {
        notifyError(error);
        return null;
      } finally {
        setCreatingThread(false);
      }
    },
    [applyDetailUpdate, flushPending, notifyError, onResetComposerOnSwitch],
  );

  const updateActiveThread = useCallback(
    async (patch: ImUpdateThreadInput) => {
      if (!activeThread) return null;
      setSavingSettings(true);
      try {
        const updated = await updateImThread(activeThread.id, patch);
        applyDetailUpdate(updated);
        return updated;
      } catch (error) {
        notifyError(error);
        return null;
      } finally {
        setSavingSettings(false);
      }
    },
    [activeThread, applyDetailUpdate, notifyError],
  );

  const deleteActiveThread = useCallback(async () => {
    if (!activeThread) return false;
    const deletedId = activeThread.id;
    setSavingSettings(true);
    try {
      await deleteImThread(deletedId);
      cancelPending(deletedId);
      client.setQueryData<ImThreadSummary[]>(imThreadsQueryKey, (current = []) =>
        current.filter((item) => item.id !== deletedId),
      );
      client.removeQueries({ queryKey: imThreadDetailQueryKey(deletedId), exact: true });
      setSelectedThreadId((current) => (current === deletedId ? null : current));
      setMobileView("list");
      setCallState(IDLE_CALL_STATE);
      onStopMediaOnHangup?.();
      showToast({ kind: "success", title: t("im.threadSettings.deleted") });
      return true;
    } catch (error) {
      notifyError(error);
      return false;
    } finally {
      setSavingSettings(false);
    }
  }, [activeThread, cancelPending, client, notifyError, onStopMediaOnHangup, showToast, t]);

  const clearActiveMessages = useCallback(
    async (afterSeq?: number) => {
      if (!activeThread) return;
      try {
        cancelPending(activeThread.id);
        const updated = await clearImMessages(activeThread.id, afterSeq);
        applyDetailUpdate(updated);
      } catch (error) {
        notifyError(error);
      }
    },
    [activeThread, applyDetailUpdate, cancelPending, notifyError],
  );

  const triggerProactiveNow = useCallback(async () => {
    if (!activeThread || proactiveInFlightRef.current) return;
    proactiveInFlightRef.current = true;
    try {
      const idleMinutes = Math.max(1, Math.round((Date.now() - lastActivityMsRef.current) / 60_000));
      const result = await triggerImProactive(activeThread.id, {
        allowCalls: activeThread.proactiveAllowCalls,
        idleMinutes,
      });
      deliverAssistantTurn(result);
    } catch (error) {
      notifyError(error);
    } finally {
      proactiveInFlightRef.current = false;
    }
  }, [activeThread, deliverAssistantTurn, notifyError]);

  useEffect(() => {
    if (!activeThread || !activeThread.proactiveEnabled || callState.status !== "idle") {
      return;
    }
    const waitMs = Math.max(30, activeThread.proactiveIntervalSec) * 1000;
    const timer = window.setTimeout(() => {
      void triggerProactiveNow();
    }, waitMs);
    return () => window.clearTimeout(timer);
  }, [
    activeMessages.length,
    activeThread?.id,
    activeThread?.proactiveEnabled,
    activeThread?.proactiveIntervalSec,
    callState.status,
    triggerProactiveNow,
  ]);

  const startCall = useCallback(
    async (mode: ImCallMode) => {
      if (!activeThread) return;
      flushPending({ suppressIncomingCall: true });
      void triggerSilentWarmup();
      const now = Date.now();
      const caller = activeThread.characters[0] || activeThread.title;
      setCallState({
        answeredAtMs: now,
        caller,
        mode,
        reason: "",
        startedAtMs: now,
        status: "active",
      });
      if (mode === "video") {
        onStartVideoCamera?.();
      }
    },
    [activeThread, flushPending, onStartVideoCamera, triggerSilentWarmup],
  );

  const acceptIncomingCall = useCallback(async () => {
    if (!activeThread || callState.status !== "ringing") return;
    flushPending({ suppressIncomingCall: true });
    void triggerSilentWarmup();
    const mode = callState.mode;
    const caller = callState.caller || activeThread.characters[0] || activeThread.title;
    setCallState({
      ...callState,
      answeredAtMs: Date.now(),
      caller,
      status: "active",
    });
    if (mode === "video") {
      onStartVideoCamera?.();
    }
    try {
      const result = await triggerImProactive(activeThread.id, {
        acceptedCallMode: mode,
        acceptedCaller: caller,
      });
      if (result.appendedMessages.length > 0) {
        appendTurnToCache(result.thread, result.appendedMessages);
        onCallSpeechReply?.(result.appendedMessages);
      }
    } catch {
      // Keep the call active even if greeting synthesis fails.
    }
  }, [
    activeThread,
    appendTurnToCache,
    callState,
    flushPending,
    onCallSpeechReply,
    onStartVideoCamera,
    triggerSilentWarmup,
  ]);

  const hangUpCall = useCallback(
    async (outcome: ImCallRecordOutcome = "ended") => {
      const current = callState;
      onStopMediaOnHangup?.();
      setCallState(IDLE_CALL_STATE);
      if (!activeThread || current.status === "idle") {
        return;
      }
      const effectiveOutcome: ImCallRecordOutcome =
        outcome === "ended" && current.status === "ringing" ? "declined" : outcome;
      const elapsedSec =
        effectiveOutcome === "ended" && current.answeredAtMs
          ? Math.max(1, Math.round((Date.now() - current.answeredAtMs) / 1000))
          : 0;
      const caller = current.caller || activeThread.characters[0] || activeThread.title;
      try {
        const res = await recordImCall(activeThread.id, {
          caller,
          durationSec: elapsedSec,
          mode: current.mode,
          outcome: effectiveOutcome,
        });
        appendTurnToCache(res.thread, [res.message]);
      } catch {
        // Non-blocking call record persistence.
      }
      if (effectiveOutcome === "declined") {
        try {
          const reply = await triggerImProactive(activeThread.id, {
            declinedCallMode: current.mode,
            declinedCaller: caller,
          });
          deliverAssistantTurn(reply, { immediate: false });
        } catch {
          // Non-blocking character reaction after declined call.
        }
      }
    },
    [activeThread, appendTurnToCache, callState, deliverAssistantTurn, onStopMediaOnHangup],
  );

  const typingSpeaker = typingState && typingState.threadId === activeThreadId ? typingState.speaker : null;

  return {
    acceptIncomingCall,
    activeContext,
    activeMessages,
    activeThread,
    activeThreadId,
    appendTurnToCache,
    applyDetailUpdate,
    applyProactiveResult: deliverAssistantTurn,
    callState,
    cancelPendingReplies: cancelPending,
    characters,
    clearActiveMessages,
    createAndSelectThread,
    creatingThread,
    deleteActiveThread,
    deliverAssistantTurn,
    detailError: detailQuery.error,
    detailLoading: detailQuery.isLoading,
    flushPendingReplies: flushPending,
    hangUpCall,
    handleIncomingInvite,
    mobileView,
    savingSettings,
    selectThread,
    setCallState,
    setMobileView,
    startCall,
    templates,
    threads,
    threadsError: threadsQuery.error,
    threadsLoading: threadsQuery.isLoading,
    triggerProactiveNow,
    triggerSilentWarmup,
    ttsWarming,
    typingSpeaker,
    updateActiveThread,
    warmupInfo,
  };
}
