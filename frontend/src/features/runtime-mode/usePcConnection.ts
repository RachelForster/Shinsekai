import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { isTauriP2pAvailable } from "../../shared/desktop/p2pApi";
import { useOptionalI18n, type MessageKey } from "../../shared/i18n";
import { p2pConnectionManager, type P2pConnectionSnapshot } from "../../shared/platform/p2pConnectionManager";
import {
  getRemoteBridgeConfig,
  RUNTIME_MODE_CHANGE_EVENT,
  type MobileConnectionMode,
} from "../../shared/platform/runtimeTarget";
import { testRemotePcBridge } from "../../shared/platform/standalone";
import { useToast } from "../../shared/ui";
import { lanErrorText } from "./pcConnectionView";

export type PcConnectionBusy = "connect" | "disconnect" | "pair" | "scan" | "unbind";
export type LanReachability = "checking" | "offline" | "ok";

/** Seconds until the next automatic try, counted down once a second. */
function useRetryCountdown(nextRetryAt: number | null): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!nextRetryAt) {
      setSeconds(0);
      return;
    }
    const update = () => setSeconds(Math.max(0, Math.ceil((nextRetryAt - Date.now()) / 1000)));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [nextRetryAt]);
  return seconds;
}

/** The stored link, re-read whenever the connection or the mode changes. */
function useStoredConnection() {
  const [config, setConfig] = useState(getRemoteBridgeConfig);
  const [snapshot, setSnapshot] = useState<P2pConnectionSnapshot>(() => p2pConnectionManager.getSnapshot());
  const refresh = useCallback(() => setConfig(getRemoteBridgeConfig()), []);

  useEffect(() => {
    setSnapshot(p2pConnectionManager.getSnapshot());
    const unsubscribe = p2pConnectionManager.subscribe((next) => {
      setSnapshot(next);
      refresh();
    });
    window.addEventListener(RUNTIME_MODE_CHANGE_EVENT, refresh);
    return () => {
      unsubscribe();
      window.removeEventListener(RUNTIME_MODE_CHANGE_EVENT, refresh);
    };
  }, [refresh]);

  return { config, refresh, snapshot };
}

/** A computer reached by its address has no live link to watch, so it is asked once whether it answers. */
function useLanReachability(active: boolean, url: string, token: string) {
  const [reachability, setReachability] = useState<LanReachability>("checking");
  const [error, setError] = useState<unknown>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!active) return;
    let current = true;
    setReachability("checking");
    setError(null);
    testRemotePcBridge({ bridgeUrl: url, token }).then(
      () => current && setReachability("ok"),
      (reason: unknown) => {
        if (!current) return;
        setReachability("offline");
        setError(reason);
      },
    );
    return () => {
      current = false;
    };
  }, [active, revision, token, url]);
  return { error, reachability, recheck: () => setRevision((value) => value + 1) };
}

/** Everything the connection screen shows and does, without how it looks. */
export function usePcConnection() {
  const { t } = useOptionalI18n();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const { config, refresh, snapshot } = useStoredConnection();
  const [busy, setBusy] = useState<PcConnectionBusy | null>(null);
  const [errorKey, setErrorKey] = useState<MessageKey | null>(null);
  const retrySeconds = useRetryCountdown(snapshot.nextRetryAt);

  const lanActive = config.mode === "remote-pc" && config.transportType !== "iroh" && Boolean(config.url);
  const lan = useLanReachability(lanActive, config.url, config.token);

  const latestRun = useRef(0);
  const run = async (kind: PcConnectionBusy, action: () => Promise<P2pConnectionSnapshot>) => {
    const thisRun = ++latestRun.current;
    setBusy(kind);
    setErrorKey(null);
    try {
      const result = await action();
      if (result.state === "connected" || kind === "disconnect" || kind === "unbind") {
        // Not awaited: a computer that has gone quiet would keep every button disabled.
        void queryClient.invalidateQueries();
      }
      return result;
    } finally {
      refresh();
      // A try can be cancelled, and the next one started, before it has ended; only the latest action clears the mark.
      if (latestRun.current === thisRun) setBusy(null);
    }
  };

  const scan = async () => {
    try {
      await run("scan", () => p2pConnectionManager.scanAndPair());
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setErrorKey(
        message.includes("CAMERA_PERMISSION_DENIED")
          ? "remoteP2p.error.cameraPermissionDenied"
          : "remoteP2p.error.pairCodeInvalid",
      );
    }
  };

  /** Resolves to whether the phone is now paired. */
  const pairWithLink = async (link: string): Promise<boolean> => {
    const cleaned = link.trim();
    if (!cleaned.toLowerCase().startsWith("shinsekai://pair")) {
      setErrorKey("remoteP2p.error.invalidPairingUri");
      return false;
    }
    return (await run("pair", () => p2pConnectionManager.pairWithUri(cleaned))).state === "connected";
  };

  const switchMode = async (mode: MobileConnectionMode, url: string, token: string) => {
    const cleanUrl = url.trim().replace(/\/+$/, "");
    if (mode === "remote-pc" && !cleanUrl) {
      showToast({
        kind: "error",
        title: t("ops.runtime.pcAddressRequiredTitle"),
        message: t("ops.runtime.pcAddressRequiredMsg"),
      });
      return;
    }
    await p2pConnectionManager.switchToLanOrStandalone({ mode, url: cleanUrl, token: token.trim() });
    refresh();
    lan.recheck();
    await queryClient.invalidateQueries();
    showToast({
      kind: "success",
      title: t(mode === "remote-pc" ? "ops.runtime.switchedPcTitle" : "ops.runtime.switchedStandaloneTitle"),
      message: t(mode === "remote-pc" ? "ops.runtime.switchedPcMsg" : "ops.runtime.switchedStandaloneMsg"),
    });
  };

  return {
    busy,
    clearError: () => setErrorKey(null),
    config,
    connect: () => run("connect", () => p2pConnectionManager.connectNow()),
    disconnect: () => run("disconnect", () => p2pConnectionManager.disconnectManual()),
    error:
      (errorKey ? t(errorKey) : null) ?? (snapshot.errorI18nKey ? t(snapshot.errorI18nKey) : snapshot.errorMessage),
    lanActive,
    lanError: lan.reachability === "offline" ? lanErrorText(lan.error, t) : null,
    lanReachability: lan.reachability,
    pairWithLink,
    recheckLan: () => {
      lan.recheck();
      // The pages that gave up on this computer have to ask it again too.
      void queryClient.invalidateQueries();
    },
    refresh,
    retrySeconds,
    scan,
    scanAvailable: isTauriP2pAvailable(),
    setAutoConnect: (enabled: boolean) => {
      p2pConnectionManager.setAutoConnect(enabled);
      refresh();
    },
    snapshot,
    switchMode,
    unbind: () => run("unbind", () => p2pConnectionManager.unbind()),
  };
}

export type PcConnection = ReturnType<typeof usePcConnection>;
