import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react";

import { recordImCall, triggerImProactive } from "../../../entities/im/repository";
import type {
  ImCallMode,
  ImCallRecordOutcome,
  ImCallState,
  ImIncomingCallInvite,
  ImMessage,
  ImProactiveResult,
  ImThreadSummary,
} from "../../../shared/platform/types";

export const IDLE_CALL_STATE: ImCallState = {
  caller: "",
  mode: "voice",
  reason: "",
  status: "idle",
};

export interface UseImCallLifecycleOptions {
  activeThread: ImThreadSummary | null;
  appendTurnToCache: (
    thread: ImThreadSummary,
    extraMessages: readonly ImMessage[],
    userMessage?: ImMessage | null,
  ) => void;
  deliverAssistantTurn: (
    result: Pick<ImProactiveResult, "thread" | "appendedMessages" | "incomingCall">,
    options?: { immediate?: boolean },
  ) => void;
  flushPending: (options?: { suppressIncomingCall?: boolean; threadId?: string }) => void;
  onCallSpeechReply?: (messages: readonly ImMessage[]) => void;
  onStartVideoCamera?: () => void;
  onStopMediaOnHangup?: () => void;
  triggerSilentWarmup: () => Promise<void>;
}

export function useImCallLifecycle({
  activeThread,
  appendTurnToCache,
  deliverAssistantTurn,
  flushPending,
  onCallSpeechReply,
  onStartVideoCamera,
  onStopMediaOnHangup,
  triggerSilentWarmup,
}: UseImCallLifecycleOptions) {
  const [callState, setCallStateRaw] = useState<ImCallState>(IDLE_CALL_STATE);
  const callStateRef = useRef<ImCallState>(callState);
  callStateRef.current = callState;
  const activeThreadRef = useRef<ImThreadSummary | null>(activeThread);
  activeThreadRef.current = activeThread;

  const setCallState = useCallback((next: SetStateAction<ImCallState>) => {
    const resolved = typeof next === "function" ? next(callStateRef.current) : next;
    callStateRef.current = resolved;
    setCallStateRaw(resolved);
  }, []);

  const persistCallRecord = useCallback(
    async (thread: ImThreadSummary, current: ImCallState, effectiveOutcome: ImCallRecordOutcome) => {
      const elapsedSec =
        effectiveOutcome === "ended" && current.answeredAtMs
          ? Math.max(1, Math.round((Date.now() - current.answeredAtMs) / 1000))
          : 0;
      const caller = current.caller || thread.characters[0] || thread.title;
      try {
        const res = await recordImCall(thread.id, {
          caller,
          durationSec: elapsedSec,
          mode: current.mode,
          outcome: effectiveOutcome,
        });
        appendTurnToCache(res.thread, [res.message]);
      } catch {
        // Non-blocking call record persistence.
      }
      return caller;
    },
    [appendTurnToCache],
  );

  const handleIncomingInvite = useCallback(
    (invite: ImIncomingCallInvite | null | undefined) => {
      if (!invite) return;
      const thread = activeThreadRef.current;
      const next: ImCallState = {
        caller: invite.caller || thread?.characters[0] || thread?.title || "",
        mode: invite.mode === "video" ? "video" : "voice",
        reason: invite.reason || "",
        startedAtMs: Date.now(),
        status: "ringing",
      };
      setCallState(next);
    },
    [setCallState],
  );

  const startCall = useCallback(
    async (mode: ImCallMode) => {
      const thread = activeThreadRef.current;
      if (!thread) return;
      flushPending({ suppressIncomingCall: true });
      void triggerSilentWarmup();
      const now = Date.now();
      const caller = thread.characters[0] || thread.title;
      const next: ImCallState = {
        answeredAtMs: now,
        caller,
        mode,
        reason: "",
        startedAtMs: now,
        status: "active",
      };
      setCallState(next);
      if (mode === "video") {
        onStartVideoCamera?.();
      }
    },
    [flushPending, onStartVideoCamera, setCallState, triggerSilentWarmup],
  );

  const acceptIncomingCall = useCallback(async () => {
    const thread = activeThreadRef.current;
    const current = callStateRef.current;
    if (!thread || current.status !== "ringing") return;
    flushPending({ suppressIncomingCall: true });
    void triggerSilentWarmup();
    const mode = current.mode;
    const caller = current.caller || thread.characters[0] || thread.title;
    setCallState({
      ...current,
      answeredAtMs: Date.now(),
      caller,
      status: "active",
    });
    if (mode === "video") {
      onStartVideoCamera?.();
    }
    try {
      const result = await triggerImProactive(thread.id, {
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
  }, [appendTurnToCache, flushPending, onCallSpeechReply, onStartVideoCamera, setCallState, triggerSilentWarmup]);

  const hangUpCall = useCallback(
    async (outcome: ImCallRecordOutcome = "ended") => {
      const current = callStateRef.current;
      const thread = activeThreadRef.current;
      setCallState(IDLE_CALL_STATE);
      onStopMediaOnHangup?.();
      if (!thread || current.status === "idle") {
        return;
      }
      const effectiveOutcome: ImCallRecordOutcome =
        outcome === "ended" && current.status === "ringing" ? "declined" : outcome;
      const caller = await persistCallRecord(thread, current, effectiveOutcome);
      if (effectiveOutcome === "declined") {
        try {
          const reply = await triggerImProactive(thread.id, {
            declinedCallMode: current.mode,
            declinedCaller: caller,
          });
          deliverAssistantTurn(reply, { immediate: false });
        } catch {
          // Non-blocking character reaction after declined call.
        }
      }
    },
    [deliverAssistantTurn, onStopMediaOnHangup, persistCallRecord, setCallState],
  );

  const finalizeUnfinishedCall = useCallback(() => {
    const current = callStateRef.current;
    const thread = activeThreadRef.current;
    if (current.status === "idle") {
      return;
    }
    setCallState(IDLE_CALL_STATE);
    onStopMediaOnHangup?.();
    if (!thread) {
      return;
    }
    const effectiveOutcome: ImCallRecordOutcome = current.status === "ringing" ? "missed" : "ended";
    void persistCallRecord(thread, current, effectiveOutcome);
  }, [onStopMediaOnHangup, persistCallRecord, setCallState]);

  const resetCallWithoutRecord = useCallback(() => {
    setCallState(IDLE_CALL_STATE);
    onStopMediaOnHangup?.();
  }, [onStopMediaOnHangup, setCallState]);

  const finalizeRef = useRef(finalizeUnfinishedCall);
  finalizeRef.current = finalizeUnfinishedCall;
  useEffect(
    () => () => {
      finalizeRef.current();
    },
    [],
  );

  return {
    acceptIncomingCall,
    callState,
    finalizeUnfinishedCall,
    hangUpCall,
    handleIncomingInvite,
    resetCallWithoutRecord,
    setCallState,
    startCall,
  };
}
