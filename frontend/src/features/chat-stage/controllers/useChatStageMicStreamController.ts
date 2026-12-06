import { useCallback, useEffect, useRef } from "react";

import type { MessageKey } from "../../../shared/i18n";
import { currentChatRendererId } from "../../../shared/platform/chatRenderer";
import { getPlatform } from "../../../shared/platform/platform";
import { isRemotePcActive } from "../../../shared/platform/runtimeTarget";
import type { ChatCommand } from "../../../shared/platform/types";
import type { ToastPayload } from "../../../shared/ui";
import {
  createMicStreamCapture,
  getMicCaptureUnavailableReason,
  type CreateMicStreamCaptureOptions,
  type MicStreamCapture,
} from "../audio/micStreamCapture";
import type { ChatStageState } from "../state/types";

export interface UseChatStageMicStreamControllerOptions {
  baseSendCommand: (command: ChatCommand) => Promise<void>;
  createCapture?: (options: CreateMicStreamCaptureOptions) => Promise<MicStreamCapture>;
  holdFlushDelayMs?: number;
  remoteMobileAccess: boolean;
  sendAudioChunk?: (buffer: ArrayBuffer) => boolean;
  showToast: (options: ToastPayload) => void;
  state: ChatStageState;
  t: (key: MessageKey, values?: Record<string, string | number>) => string;
}

const PERMISSION_ERROR_NAMES = new Set(["NotAllowedError", "PermissionDeniedError", "SecurityError"]);

function isPermissionDeniedError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const name = String((error as { name?: unknown }).name ?? "");
  return PERMISSION_ERROR_NAMES.has(name);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function defaultSendAudioChunk(buffer: ArrayBuffer): boolean {
  return getPlatform().chat?.sendAudioChunk?.(buffer) ?? false;
}

export function useChatStageMicStreamController({
  baseSendCommand,
  createCapture = createMicStreamCapture,
  holdFlushDelayMs = 60,
  remoteMobileAccess,
  sendAudioChunk = defaultSendAudioChunk,
  showToast,
  state,
  t,
}: UseChatStageMicStreamControllerOptions) {
  const rendererId = currentChatRendererId();
  const stateRef = useRef(state);
  stateRef.current = state;

  const captureRef = useRef<MicStreamCapture | null>(null);
  const modeRef = useRef<"continuous" | "hold" | null>(null);
  const requestSeqRef = useRef(0);
  const hasObservedServerAsrRef = useRef(false);

  const baseSendCommandRef = useRef(baseSendCommand);
  baseSendCommandRef.current = baseSendCommand;
  const sendAudioChunkRef = useRef(sendAudioChunk);
  sendAudioChunkRef.current = sendAudioChunk;
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  const tRef = useRef(t);
  tRef.current = t;

  const stopActiveCapture = useCallback(() => {
    const capture = captureRef.current;
    captureRef.current = null;
    modeRef.current = null;
    hasObservedServerAsrRef.current = false;
    capture?.stop();
  }, []);

  const showErrorToast = useCallback((messageKey: MessageKey) => {
    showToastRef.current({
      kind: "error",
      message: tRef.current(messageKey),
      title: tRef.current("common.operationFailed"),
    });
  }, []);

  const startClientCapture = useCallback(
    async (command: ChatCommand) => {
      const isRemoteClient = remoteMobileAccess || isRemotePcActive();
      const unavailableReason = getMicCaptureUnavailableReason();
      const currentState = stateRef.current;
      const wsReady = currentState.transportMode === "websocket" && currentState.transportState === "connected";

      if (isRemoteClient) {
        if (unavailableReason === "https") {
          showErrorToast("chat.input.micRequiresHttps");
          return;
        }
        if (unavailableReason === "unsupported") {
          showErrorToast("chat.input.micUnsupported");
          return;
        }
        if (!wsReady) {
          showErrorToast("chat.input.micRequiresRealtime");
          return;
        }
      } else if (unavailableReason !== null || !wsReady) {
        await baseSendCommandRef.current(command);
        return;
      }

      stopActiveCapture();
      const requestSeq = ++requestSeqRef.current;
      let capture: MicStreamCapture;
      try {
        capture = await createCapture({
          initialMuted: command.type === "resume-asr",
          onChunk: (buffer) => {
            sendAudioChunkRef.current(buffer);
          },
          onEnded: () => {
            if (captureRef.current !== capture) {
              return;
            }
            captureRef.current = null;
            modeRef.current = null;
            hasObservedServerAsrRef.current = false;
            void baseSendCommandRef
              .current({
                payload: { rendererId },
                type: "pause-asr",
              })
              .catch(() => undefined);
          },
        });
      } catch (error) {
        if (isPermissionDeniedError(error)) {
          showErrorToast("chat.input.micDenied");
          return;
        }
        if (isRemoteClient) {
          showErrorToast("chat.input.micError");
          return;
        }
        await baseSendCommandRef.current(command);
        return;
      }

      if (requestSeqRef.current !== requestSeq) {
        capture.stop();
        return;
      }

      captureRef.current = capture;
      modeRef.current = command.type === "begin-asr-hold" ? "hold" : "continuous";
      hasObservedServerAsrRef.current = false;

      try {
        await baseSendCommandRef.current({
          ...command,
          payload: { audioSource: "client", rendererId },
        });
      } catch (error) {
        if (captureRef.current === capture) {
          stopActiveCapture();
        }
        throw error;
      }
    },
    [createCapture, remoteMobileAccess, rendererId, showErrorToast, stopActiveCapture],
  );

  const sendCommand = useCallback(
    async (command: ChatCommand) => {
      if (command.type === "resume-asr" || command.type === "begin-asr-hold") {
        await startClientCapture(command);
        return;
      }

      if (command.type === "finish-asr-hold") {
        requestSeqRef.current += 1;
        const capture = captureRef.current;
        if (capture) {
          capture.flush();
          stopActiveCapture();
          if (holdFlushDelayMs > 0) {
            await sleep(holdFlushDelayMs);
          }
        }
        await baseSendCommandRef.current(command);
        return;
      }

      if (command.type === "cancel-asr-hold") {
        requestSeqRef.current += 1;
        stopActiveCapture();
        await baseSendCommandRef.current(command);
        return;
      }

      if (command.type === "pause-asr") {
        requestSeqRef.current += 1;
        const hadClientCapture = captureRef.current !== null;
        stopActiveCapture();
        if (hadClientCapture) {
          await baseSendCommandRef.current({
            ...command,
            payload: { rendererId },
          });
          return;
        }
        await baseSendCommandRef.current(command);
        return;
      }

      await baseSendCommandRef.current(command);
    },
    [holdFlushDelayMs, rendererId, startClientCapture, stopActiveCapture],
  );

  useEffect(() => {
    const capture = captureRef.current;
    if (!capture) {
      return;
    }
    if (state.asrEnabled || state.asrLoading || state.asrRunning) {
      hasObservedServerAsrRef.current = true;
    }

    const ownedByAnotherRenderer =
      state.asrAudioSource === "client" && Boolean(state.asrOwnerRendererId) && state.asrOwnerRendererId !== rendererId;
    const lostWsTransport = state.transportMode !== "websocket" || state.transportState !== "connected";
    const serverStopped =
      hasObservedServerAsrRef.current && !state.asrEnabled && !state.asrLoading && !state.asrRunning;

    if (
      Boolean(state.sessionClosedReason) ||
      lostWsTransport ||
      state.asrAudioSource === "local" ||
      ownedByAnotherRenderer ||
      serverStopped
    ) {
      stopActiveCapture();
      return;
    }

    const shouldMute =
      modeRef.current === "continuous"
        ? !state.asrRunning
        : Boolean(state.asrEnabled) && !state.asrRunning && !state.asrLoading;
    capture.setMuted(shouldMute);
  }, [
    rendererId,
    state.asrAudioSource,
    state.asrEnabled,
    state.asrLoading,
    state.asrOwnerRendererId,
    state.asrRunning,
    state.sessionClosedReason,
    state.transportMode,
    state.transportState,
    stopActiveCapture,
  ]);

  useEffect(
    () => () => {
      requestSeqRef.current += 1;
      stopActiveCapture();
    },
    [stopActiveCapture],
  );

  return { sendCommand };
}
