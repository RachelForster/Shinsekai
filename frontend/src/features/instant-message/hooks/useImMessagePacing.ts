import { useCallback, useEffect, useRef, useState } from "react";

import { isVoiceOnlyMessage } from "../../../shared/platform/slices/imSegments";
import type { ImIncomingCallInvite, ImMessage, ImThreadSummary } from "../../../shared/platform/types";
import { buildRevealedThreadSummary, computeImReplyDelayMs } from "../model/imPacing";

export interface ImTypingState {
  isVoice: boolean;
  speaker: string;
  threadId: string;
}

export interface EnqueueImRepliesOptions {
  immediate?: boolean;
  incomingCall?: ImIncomingCallInvite | null;
  messages: readonly ImMessage[];
  thread: ImThreadSummary;
}

export interface FlushImRepliesOptions {
  suppressIncomingCall?: boolean;
  threadId?: string;
}

export interface UseImMessagePacingOptions {
  onIncomingInvite: (invite: ImIncomingCallInvite) => void;
  onRevealMessage: (thread: ImThreadSummary, message: ImMessage) => void;
  onTouchActivity?: () => void;
  onUpsertThread: (thread: ImThreadSummary) => void;
}

interface PendingDelivery {
  finalThread: ImThreadSummary;
  incomingCall: ImIncomingCallInvite | null;
  nextIndex: number;
  queue: ImMessage[];
  threadId: string;
  timerId: number | null;
}

function clearJobTimer(job: PendingDelivery): void {
  if (job.timerId !== null) {
    window.clearTimeout(job.timerId);
    job.timerId = null;
  }
}

/**
 * Staggers assistant IM reply bubbles with character-length-proportional
 * typing delays while exposing the active typing speaker for UI feedback.
 */
export function useImMessagePacing(options: UseImMessagePacingOptions) {
  const callbacksRef = useRef(options);
  callbacksRef.current = options;

  const pendingRef = useRef<PendingDelivery | null>(null);
  const [typingState, setTypingState] = useState<ImTypingState | null>(null);

  const commitRemaining = useCallback((job: PendingDelivery, suppressIncomingCall: boolean, updateState: boolean) => {
    clearJobTimer(job);
    if (pendingRef.current === job) {
      pendingRef.current = null;
    }
    if (updateState) {
      setTypingState(null);
    }
    const cb = callbacksRef.current;
    if (job.nextIndex >= job.queue.length) {
      cb.onUpsertThread(job.finalThread);
    } else {
      for (let i = job.nextIndex; i < job.queue.length; i += 1) {
        const msg = job.queue[i];
        const stepThread = buildRevealedThreadSummary(job.finalThread, msg, i === job.queue.length - 1);
        cb.onRevealMessage(stepThread, msg);
      }
      job.nextIndex = job.queue.length;
    }
    cb.onTouchActivity?.();
    if (!suppressIncomingCall && job.incomingCall) {
      cb.onIncomingInvite(job.incomingCall);
    }
  }, []);

  const scheduleNext = useCallback((job: PendingDelivery) => {
    const cb = callbacksRef.current;
    while (pendingRef.current === job && job.nextIndex < job.queue.length) {
      const msg = job.queue[job.nextIndex];
      const delayMs = computeImReplyDelayMs(msg, job.nextIndex);
      if (delayMs <= 0) {
        const isFinal = job.nextIndex === job.queue.length - 1;
        job.nextIndex += 1;
        cb.onRevealMessage(buildRevealedThreadSummary(job.finalThread, msg, isFinal), msg);
        cb.onTouchActivity?.();
        continue;
      }
      setTypingState({
        isVoice: isVoiceOnlyMessage(msg),
        speaker: msg.sender || job.finalThread.characters[0] || "",
        threadId: job.threadId,
      });
      job.timerId = window.setTimeout(() => {
        if (pendingRef.current !== job) return;
        job.timerId = null;
        const isFinal = job.nextIndex === job.queue.length - 1;
        job.nextIndex += 1;
        callbacksRef.current.onRevealMessage(buildRevealedThreadSummary(job.finalThread, msg, isFinal), msg);
        callbacksRef.current.onTouchActivity?.();
        scheduleNext(job);
      }, delayMs);
      return;
    }
    if (pendingRef.current === job && job.nextIndex >= job.queue.length) {
      pendingRef.current = null;
      setTypingState(null);
      if (job.incomingCall) {
        callbacksRef.current.onIncomingInvite(job.incomingCall);
      }
    }
  }, []);

  const flushPending = useCallback(
    (flushOptions?: FlushImRepliesOptions) => {
      const current = pendingRef.current;
      if (!current) return;
      if (flushOptions?.threadId && current.threadId !== flushOptions.threadId) return;
      commitRemaining(current, Boolean(flushOptions?.suppressIncomingCall), true);
    },
    [commitRemaining],
  );

  const cancelPending = useCallback((threadId?: string) => {
    const current = pendingRef.current;
    if (!current) return;
    if (threadId && current.threadId !== threadId) return;
    clearJobTimer(current);
    pendingRef.current = null;
    setTypingState(null);
  }, []);

  const enqueueMessages = useCallback(
    ({ immediate = false, incomingCall = null, messages, thread }: EnqueueImRepliesOptions) => {
      if (pendingRef.current) {
        commitRemaining(pendingRef.current, true, true);
      }
      const cb = callbacksRef.current;
      if (messages.length === 0) {
        cb.onUpsertThread(thread);
        if (incomingCall) {
          cb.onIncomingInvite(incomingCall);
        }
        return;
      }
      if (immediate) {
        for (let i = 0; i < messages.length; i += 1) {
          const msg = messages[i];
          cb.onRevealMessage(buildRevealedThreadSummary(thread, msg, i === messages.length - 1), msg);
        }
        cb.onTouchActivity?.();
        if (incomingCall) {
          cb.onIncomingInvite(incomingCall);
        }
        return;
      }
      const job: PendingDelivery = {
        finalThread: thread,
        incomingCall,
        nextIndex: 0,
        queue: [...messages],
        threadId: thread.id,
        timerId: null,
      };
      pendingRef.current = job;
      scheduleNext(job);
    },
    [commitRemaining, scheduleNext],
  );

  useEffect(() => {
    return () => {
      if (pendingRef.current) {
        commitRemaining(pendingRef.current, true, false);
      }
    };
  }, [commitRemaining]);

  return {
    cancelPending,
    enqueueMessages,
    flushPending,
    typingState,
  };
}
