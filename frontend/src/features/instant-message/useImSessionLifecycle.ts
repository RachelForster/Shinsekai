import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { charactersQueryKey, listCharacters } from "../../entities/character/repository";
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
} from "../../entities/im/repository";
import { listTemplates, templatesQueryKey } from "../../entities/template/repository";
import type { TranslateFn } from "../../shared/i18n";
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
} from "../../shared/platform/types";
import type { ToastPayload } from "../../shared/ui";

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

  const threadsQuery = useQuery({
    queryKey: imThreadsQueryKey,
    queryFn: listImThreads,
    staleTime: 0,
  });

  const charactersQuery = useQuery({
    queryKey: charactersQueryKey,
    queryFn: listCharacters,
  });

  const templatesQuery = useQuery({
    queryKey: templatesQueryKey,
    queryFn: listTemplates,
  });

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

  const upsertThreadSummary = useCallback(
    (summary: ImThreadSummary) => {
      client.setQueryData<ImThreadSummary[]>(imThreadsQueryKey, (current = []) => {
        const exists = current.some((item) => item.id === summary.id);
        const updated = exists
          ? current.map((item) => (item.id === summary.id ? summary : item))
          : [summary, ...current];
        return [...updated].sort((a, b) => (b.lastMessageAt || b.updatedAt) - (a.lastMessageAt || a.updatedAt));
      });
    },
    [client],
  );

  const applyDetailUpdate = useCallback(
    (detail: ImThreadDetail) => {
      client.setQueryData<ImThreadDetail>(imThreadDetailQueryKey(detail.thread.id), detail);
      upsertThreadSummary(detail.thread);
    },
    [client, upsertThreadSummary],
  );

  const appendTurnToCache = useCallback(
    (thread: ImThreadSummary, extraMessages: readonly ImMessage[], userMessage?: ImMessage | null) => {
      const additions = [userMessage, ...extraMessages].filter((m): m is ImMessage => Boolean(m));
      client.setQueryData<ImThreadDetail | undefined>(imThreadDetailQueryKey(thread.id), (prev) => {
        if (!prev) {
          return prev;
        }
        const byId = new Map(prev.messages.map((m) => [m.id, m]));
        for (const msg of additions) {
          byId.set(msg.id, msg);
        }
        const merged = [...byId.values()].sort((a, b) => a.seq - b.seq);
        return { ...prev, thread, messages: merged };
      });
      upsertThreadSummary(thread);
      lastActivityMsRef.current = Date.now();
    },
    [client, upsertThreadSummary],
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

  const selectThread = useCallback(
    (threadId: string) => {
      if (threadId === activeThreadId) {
        setMobileView("thread");
        return;
      }
      setSelectedThreadId(threadId);
      setMobileView("thread");
      lastActivityMsRef.current = Date.now();
      onResetComposerOnSwitch?.();
      if (callState.status !== "idle") {
        setCallState(IDLE_CALL_STATE);
        onStopMediaOnHangup?.();
      }
    },
    [activeThreadId, callState.status, onResetComposerOnSwitch, onStopMediaOnHangup],
  );

  const createAndSelectThread = useCallback(
    async (input: ImCreateThreadInput) => {
      setCreatingThread(true);
      try {
        const created = await createImThread(input);
        applyDetailUpdate(created);
        setSelectedThreadId(created.thread.id);
        setMobileView("thread");
        lastActivityMsRef.current = Date.now();
        onResetComposerOnSwitch?.();
        return created;
      } catch (error) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : undefined,
          title: t("common.operationFailed"),
        });
        return null;
      } finally {
        setCreatingThread(false);
      }
    },
    [applyDetailUpdate, onResetComposerOnSwitch, showToast, t],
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
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : undefined,
          title: t("common.operationFailed"),
        });
        return null;
      } finally {
        setSavingSettings(false);
      }
    },
    [activeThread, applyDetailUpdate, showToast, t],
  );

  const deleteActiveThread = useCallback(async () => {
    if (!activeThread) return false;
    const deletedId = activeThread.id;
    setSavingSettings(true);
    try {
      await deleteImThread(deletedId);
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
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : undefined,
        title: t("common.operationFailed"),
      });
      return false;
    } finally {
      setSavingSettings(false);
    }
  }, [activeThread, client, onStopMediaOnHangup, showToast, t]);

  const clearActiveMessages = useCallback(
    async (afterSeq?: number) => {
      if (!activeThread) return;
      try {
        const updated = await clearImMessages(activeThread.id, afterSeq);
        applyDetailUpdate(updated);
      } catch (error) {
        showToast({
          kind: "error",
          message: error instanceof Error ? error.message : undefined,
          title: t("common.operationFailed"),
        });
      }
    },
    [activeThread, applyDetailUpdate, showToast, t],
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

  const applyProactiveResult = useCallback(
    (result: ImProactiveResult) => {
      if (result.appendedMessages.length > 0) {
        appendTurnToCache(result.thread, result.appendedMessages);
      } else {
        upsertThreadSummary(result.thread);
      }
      if (result.incomingCall) {
        handleIncomingInvite(result.incomingCall);
      }
    },
    [appendTurnToCache, handleIncomingInvite, upsertThreadSummary],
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
      applyProactiveResult(result);
    } catch (error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : undefined,
        title: t("common.operationFailed"),
      });
    } finally {
      proactiveInFlightRef.current = false;
    }
  }, [activeThread, applyProactiveResult, showToast, t]);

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
    [activeThread, onStartVideoCamera, triggerSilentWarmup],
  );

  const acceptIncomingCall = useCallback(async () => {
    if (!activeThread || callState.status !== "ringing") return;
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
  }, [activeThread, appendTurnToCache, callState, onCallSpeechReply, onStartVideoCamera, triggerSilentWarmup]);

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
      try {
        const res = await recordImCall(activeThread.id, {
          caller: current.caller || activeThread.characters[0] || activeThread.title,
          durationSec: elapsedSec,
          mode: current.mode,
          outcome: effectiveOutcome,
        });
        appendTurnToCache(res.thread, [res.message]);
      } catch {
        // Non-blocking call record persistence.
      }
    },
    [activeThread, appendTurnToCache, callState, onStopMediaOnHangup],
  );

  return {
    acceptIncomingCall,
    activeContext,
    activeMessages,
    activeThread,
    activeThreadId,
    appendTurnToCache,
    applyDetailUpdate,
    applyProactiveResult,
    callState,
    characters,
    clearActiveMessages,
    createAndSelectThread,
    creatingThread,
    deleteActiveThread,
    detailError: detailQuery.error,
    detailLoading: detailQuery.isLoading,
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
    updateActiveThread,
    warmupInfo,
  };
}
