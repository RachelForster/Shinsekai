import { useCallback, useEffect, useRef, useState } from "react";

import { getPerceptionStatus, startPerceptionLocalServer } from "../../../entities/perception/repository";
import type {
  PerceptionHealthProbe,
  PerceptionLocalServerStatus,
  PerceptionSetupStatus,
  PerceptionStatusResponse,
  TaskSnapshot,
} from "../../../shared/platform/types";
import {
  errorMessage,
  isLocalPerceptionBaseUrl,
  isLocalServerUnsupportedByResponse,
  isPerceptionServiceReady,
  isSameLocalTarget,
  isServerTerminalFailure,
  isStaleManagedLocalServer,
  runPreflightPreparationFlow,
  startSkippedLocalServer,
  type PerceptionPreflightMode,
  type ScreenSharePreflightErrorKind,
  type ScreenSharePreflightPhase,
} from "./screenSharePreflightPolicy";

export {
  isLocalPerceptionBaseUrl,
  type PerceptionPreflightMode,
  type ScreenSharePreflightErrorKind,
  type ScreenSharePreflightPhase,
};

export interface UseScreenSharePreflightOptions {
  mode?: PerceptionPreflightMode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStartSharing: (mode?: PerceptionPreflightMode) => Promise<void> | void;
  screenSharing: boolean;
  screenShareStarting: boolean;
  sessionClosed: boolean;
}

const AUTO_LAUNCH_GESTURE_WINDOW_MS = 4000;
// On Windows the backend needs about 4.5 s to report a stopped service at "localhost".
const CHECK_TIMEOUT_MS = 6_000;
const POLL_INTERVAL_MS = 900;
const MAX_CONSECUTIVE_POLL_ERRORS = 3;

class ProbeTimeoutError extends Error {
  constructor() {
    super("probe_timeout");
  }
}

export function useScreenSharePreflight({
  mode = "screen_share",
  open,
  onOpenChange,
  onStartSharing,
  screenSharing,
  screenShareStarting,
  sessionClosed,
}: UseScreenSharePreflightOptions) {
  const [phase, setPhase] = useState<ScreenSharePreflightPhase>("idle");
  const [activeMode, setActiveMode] = useState<PerceptionPreflightMode>(mode);
  const [status, setStatus] = useState<PerceptionStatusResponse | null>(null);
  const [localServer, setLocalServer] = useState<PerceptionLocalServerStatus | null>(null);
  const [setup, setSetup] = useState<PerceptionSetupStatus | null>(null);
  const [health, setHealth] = useState<PerceptionHealthProbe | null>(null);
  const [setupTask, setSetupTask] = useState<TaskSnapshot | null>(null);
  const [installingPackage, setInstallingPackage] = useState<string>();
  const [errorKind, setErrorKind] = useState<ScreenSharePreflightErrorKind | null>(null);
  const [errorDetail, setErrorDetail] = useState("");

  const runTokenRef = useRef(0);
  const pollTimerRef = useRef<number>(0);
  const probeTimerRef = useRef<number>(0);
  const modeRef = useRef<PerceptionPreflightMode>(mode);
  modeRef.current = mode;

  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const onStartSharingRef = useRef(onStartSharing);
  onStartSharingRef.current = onStartSharing;
  const flagsRef = useRef({ screenSharing, screenShareStarting, sessionClosed });
  flagsRef.current = { screenSharing, screenShareStarting, sessionClosed };

  const clearTimers = useCallback(() => {
    if (pollTimerRef.current) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = 0;
    }
    if (probeTimerRef.current) {
      window.clearTimeout(probeTimerRef.current);
      probeTimerRef.current = 0;
    }
  }, []);

  const failWith = useCallback((kind: ScreenSharePreflightErrorKind, detail = "") => {
    setErrorKind(kind);
    setErrorDetail(detail);
    setPhase("error");
  }, []);

  const applyStatusResponse = useCallback((response: PerceptionStatusResponse, includeHealth = false) => {
    setStatus(response);
    if (response.localServer || includeHealth) setLocalServer(response.localServer ?? null);
    if (response.setup || includeHealth) setSetup(response.setup ?? null);
    if (includeHealth) setHealth(response.health ?? null);
  }, []);

  const resetTransientState = useCallback(() => {
    setPhase("idle");
    setStatus(null);
    setLocalServer(null);
    setSetup(null);
    setHealth(null);
    setSetupTask(null);
    setInstallingPackage(undefined);
    setErrorKind(null);
    setErrorDetail("");
  }, []);

  const close = useCallback(() => {
    runTokenRef.current += 1;
    clearTimers();
    resetTransientState();
    onOpenChangeRef.current(false);
  }, [clearTimers, resetTransientState]);

  const probeStatusWithTimeout = useCallback(async (token: number) => {
    if (probeTimerRef.current) {
      window.clearTimeout(probeTimerRef.current);
      probeTimerRef.current = 0;
    }
    const request = getPerceptionStatus({ probe: true });
    void request.catch(() => {});
    let timerId = 0;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timerId = window.setTimeout(() => {
        if (probeTimerRef.current === timerId) probeTimerRef.current = 0;
        if (runTokenRef.current === token) reject(new ProbeTimeoutError());
      }, CHECK_TIMEOUT_MS);
      probeTimerRef.current = timerId;
    });
    try {
      return await Promise.race([request, timeoutPromise]);
    } finally {
      if (timerId) {
        window.clearTimeout(timerId);
        if (probeTimerRef.current === timerId) probeTimerRef.current = 0;
      }
    }
  }, []);

  const verifyProbeReady = useCallback(
    async (token: number) => {
      try {
        const probed = await probeStatusWithTimeout(token);
        if (runTokenRef.current !== token) return;
        applyStatusResponse(probed, true);
        if (isPerceptionServiceReady(probed)) {
          setPhase("ready");
          return;
        }
        if (probed.health?.ok && probed.health.modelPresent === false) {
          failWith("model_mismatch");
        } else {
          failWith("unreachable", probed.health?.error || probed.localServer?.error || "");
        }
      } catch (error) {
        if (runTokenRef.current !== token) return;
        if (error instanceof ProbeTimeoutError) {
          failWith("check_timeout");
        } else {
          failWith("unknown", errorMessage(error));
        }
      }
    },
    [applyStatusResponse, failWith, probeStatusWithTimeout],
  );

  const schedulePoll = useCallback(
    (token: number, consecutiveErrors: number) => {
      if (pollTimerRef.current) {
        window.clearTimeout(pollTimerRef.current);
        pollTimerRef.current = 0;
      }
      pollTimerRef.current = window.setTimeout(() => {
        pollTimerRef.current = 0;
        if (runTokenRef.current !== token) return;
        void (async () => {
          try {
            const response = await getPerceptionStatus({ probe: false });
            if (runTokenRef.current !== token) return;
            applyStatusResponse(response);
            const srv = response.localServer;
            if (srv?.state === "running" || srv?.state === "external_running") {
              await verifyProbeReady(token);
              return;
            }
            if (isServerTerminalFailure(srv)) {
              failWith("server_failed", srv?.error || "");
              return;
            }
            schedulePoll(token, 0);
          } catch (error) {
            if (runTokenRef.current !== token) return;
            const nextErrors = consecutiveErrors + 1;
            if (nextErrors < MAX_CONSECUTIVE_POLL_ERRORS) {
              schedulePoll(token, nextErrors);
              return;
            }
            failWith("unknown", errorMessage(error));
          }
        })();
      }, POLL_INTERVAL_MS);
    },
    [applyStatusResponse, failWith, verifyProbeReady],
  );

  const startLocalServerAndPoll = useCallback(
    async (token: number) => {
      setPhase("starting");
      setErrorKind(null);
      setErrorDetail("");
      try {
        const result = await startPerceptionLocalServer();
        if (runTokenRef.current !== token) return;
        const srv = result.localServer;
        setLocalServer(srv);
        if (srv.state === "running" || srv.state === "external_running") {
          await verifyProbeReady(token);
          return;
        }
        if (isServerTerminalFailure(srv)) {
          failWith("server_failed", srv.error || "");
          return;
        }
        schedulePoll(token, 0);
      } catch (error) {
        if (runTokenRef.current !== token) return;
        failWith("server_failed", errorMessage(error));
      }
    },
    [failWith, schedulePoll, verifyProbeReady],
  );

  const runCheck = useCallback(
    async (allowAutoLaunch: boolean, requestedMode?: PerceptionPreflightMode) => {
      const effectiveMode = requestedMode ?? modeRef.current;
      modeRef.current = effectiveMode;
      setActiveMode(effectiveMode);

      const flags = flagsRef.current;
      if (flags.sessionClosed || flags.screenSharing || flags.screenShareStarting) return;
      if (
        allowAutoLaunch &&
        effectiveMode === "screen_share" &&
        (typeof navigator === "undefined" || typeof navigator.mediaDevices?.getDisplayMedia !== "function")
      ) {
        void onStartSharingRef.current(effectiveMode);
        return;
      }
      if (
        allowAutoLaunch &&
        effectiveMode === "video_call" &&
        (typeof navigator === "undefined" || typeof navigator.mediaDevices?.getUserMedia !== "function")
      ) {
        void onStartSharingRef.current(effectiveMode);
        return;
      }

      runTokenRef.current += 1;
      const token = runTokenRef.current;
      clearTimers();
      resetTransientState();
      onOpenChangeRef.current(true);
      setPhase("checking");

      const startedAt = Date.now();
      try {
        const response = await probeStatusWithTimeout(token);
        if (runTokenRef.current !== token) return;
        applyStatusResponse(response, true);

        if (isPerceptionServiceReady(response)) {
          if (allowAutoLaunch && Date.now() - startedAt < AUTO_LAUNCH_GESTURE_WINDOW_MS) {
            close();
            void onStartSharingRef.current(effectiveMode);
            return;
          }
          setPhase("ready");
          return;
        }

        const local = isLocalPerceptionBaseUrl(response.config?.baseUrl);
        if (isLocalServerUnsupportedByResponse(response) && local) {
          setPhase("remote_only");
          return;
        }
        if (!local) {
          if (response.health?.ok && response.health.modelPresent === false) {
            failWith("model_mismatch");
          } else {
            failWith("unreachable", response.health?.error || "");
          }
          return;
        }

        if (response.health?.ok && response.health.modelPresent === false && !response.localServer?.managed) {
          failWith("model_mismatch");
          return;
        }

        if (isStaleManagedLocalServer(response, local)) {
          if (response.health?.ok && response.health.modelPresent === false) {
            failWith("model_mismatch");
          } else {
            failWith("unreachable", response.health?.error || response.localServer?.error || "");
          }
          return;
        }

        if (
          response.localServer?.state === "starting" &&
          !response.localServer.error &&
          isSameLocalTarget(response.localServer, response.config)
        ) {
          setPhase("starting");
          schedulePoll(token, 0);
          return;
        }

        if (response.setup?.status === "missing_dependency") {
          setPhase("setup_needed");
          return;
        }
        if (response.setup?.status === "not_started") {
          if (response.setup.downloadable !== false) {
            setPhase("setup_needed");
          } else {
            failWith("missing_gguf", response.setup.message || "");
          }
          return;
        }
        if (response.setup?.status === "error") {
          failWith("setup_error", response.setup.message || "");
          return;
        }

        await startLocalServerAndPoll(token);
      } catch (error) {
        if (runTokenRef.current !== token) return;
        if (error instanceof ProbeTimeoutError) {
          failWith("check_timeout");
        } else {
          failWith("unknown", errorMessage(error));
        }
      }
    },
    [
      applyStatusResponse,
      clearTimers,
      close,
      failWith,
      probeStatusWithTimeout,
      resetTransientState,
      schedulePoll,
      startLocalServerAndPoll,
    ],
  );

  const prepareAndStart = useCallback(async () => {
    const flags = flagsRef.current;
    if (flags.sessionClosed || flags.screenSharing || flags.screenShareStarting) return;
    runTokenRef.current += 1;
    const token = runTokenRef.current;
    clearTimers();
    setPhase("installing");
    setSetupTask(null);
    setInstallingPackage(undefined);
    setErrorKind(null);
    setErrorDetail("");

    try {
      const outcome = await runPreflightPreparationFlow({
        isCurrent: () => runTokenRef.current === token,
        onInstallingPackage: setInstallingPackage,
        onSetup: setSetup,
        onStatus: (res) => applyStatusResponse(res),
        onTask: setSetupTask,
      });
      if (outcome.kind === "cancelled") return;
      if (outcome.kind === "remote_only") {
        setPhase("remote_only");
        return;
      }
      if (outcome.kind === "error") {
        failWith(outcome.errorKind, outcome.detail);
        return;
      }
      await startLocalServerAndPoll(token);
    } catch (error) {
      if (runTokenRef.current !== token) return;
      setSetupTask(null);
      setInstallingPackage(undefined);
      failWith("setup_error", errorMessage(error));
    }
  }, [applyStatusResponse, clearTimers, failWith, startLocalServerAndPoll]);

  const openAndCheck = useCallback(
    (requestedMode?: PerceptionPreflightMode) => runCheck(true, requestedMode),
    [runCheck],
  );
  const retry = useCallback(() => runCheck(true, modeRef.current), [runCheck]);

  const proceedToShare = useCallback(() => {
    const selectedMode = modeRef.current;
    // The check gave up before it could start the service.
    const startSkipped = errorKind === "check_timeout";
    close();
    void onStartSharingRef.current(selectedMode);
    if (startSkipped) void startSkippedLocalServer();
  }, [close, errorKind]);

  useEffect(() => {
    if (!open) {
      runTokenRef.current += 1;
      clearTimers();
      resetTransientState();
    }
  }, [clearTimers, open, resetTransientState]);

  useEffect(() => {
    if (open && (screenSharing || sessionClosed)) {
      close();
    }
  }, [close, open, screenSharing, sessionClosed]);

  useEffect(
    () => () => {
      runTokenRef.current += 1;
      clearTimers();
    },
    [clearTimers],
  );

  return {
    activeMode,
    close,
    errorDetail,
    errorKind,
    health,
    installingPackage,
    localServer,
    openAndCheck,
    phase,
    prepareAndStart,
    proceedToShare,
    retry,
    setup,
    setupTask,
    status,
  };
}
