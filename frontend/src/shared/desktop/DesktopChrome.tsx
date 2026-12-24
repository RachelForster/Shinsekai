import { Check, Copy, Maximize2, Minus, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useLocation } from "react-router-dom";

import { useI18n } from "../i18n";
import { Button } from "../ui/Button";
import {
  closeDesktopWindow,
  desktopRestartErrorMessage,
  getDesktopRuntimeState,
  isDesktopBridgeConnectionError,
  isDesktopRestarting,
  isTauriDesktop,
  minimizeDesktopWindow,
  onDesktopRuntimeProgress,
  repairDesktopRuntime,
  startDesktopWindowDrag,
  toggleMaximizeDesktopWindow,
  writeDesktopRestartDebugLog,
  type DesktopRuntimeProgress,
  type DesktopRuntimeRepairAction,
  type DesktopRuntimeState,
} from "./desktopApi";
import { RuntimeProgressPanel } from "./RuntimeProgressPanel";
import { ProjectRootGate } from "./ProjectRootGate";
import { DesktopCloseDialog } from "./DesktopCloseDialog";
import { appendRuntimeProgressLog } from "./runtimeProgressLog";

export interface DesktopTitleBarProps {
  className?: string;
  hitTarget?: boolean;
  onClose?: () => Promise<void>;
  onMaximize?: () => Promise<void>;
  onMinimize?: () => Promise<void>;
  slotId?: string;
  slotSource?: string;
  title?: string;
}

export function DesktopTitleBar({
  className,
  hitTarget = false,
  onClose = closeDesktopWindow,
  onMaximize = toggleMaximizeDesktopWindow,
  onMinimize = minimizeDesktopWindow,
  slotId,
  slotSource,
  title = "Shinsekai",
}: DesktopTitleBarProps) {
  const { t } = useI18n();
  const runWindowAction = useCallback((action: () => Promise<void>) => {
    void action().catch((error) => {
      console.error("Desktop window action failed", error);
    });
  }, []);

  const handleTitleBarMouseDown = useCallback((event: MouseEvent<HTMLElement>) => {
    if (event.button !== 0 || event.detail > 1) {
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest("[data-window-control]")) {
      return;
    }
    void startDesktopWindowDrag().catch((error) => {
      console.error("Desktop window drag failed", error);
    });
  }, []);

  const handleTitleBarDoubleClick = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("[data-window-control]")) {
        return;
      }
      runWindowAction(onMaximize);
    },
    [onMaximize, runWindowAction],
  );

  return (
    <header
      className={className ? `desktop-titlebar ${className}` : "desktop-titlebar"}
      data-chat-stage-hitbox={hitTarget ? "true" : undefined}
      data-tauri-drag-region
      data-window-slot={slotId}
      data-window-slot-source={slotSource}
      onDoubleClick={handleTitleBarDoubleClick}
      onMouseDown={handleTitleBarMouseDown}
    >
      <div className="desktop-titlebar__brand" data-tauri-drag-region>
        <img alt="" aria-hidden className="desktop-titlebar__icon" src="./favicon.png" />
        <span className="desktop-titlebar__title">{title}</span>
      </div>
      <div className="desktop-titlebar__controls">
        <button
          aria-label={t("desktop.titlebar.minimize")}
          className="desktop-titlebar__button"
          data-window-control
          onClick={() => runWindowAction(onMinimize)}
          type="button"
        >
          <Minus aria-hidden />
        </button>
        <button
          aria-label={t("desktop.titlebar.maximize")}
          className="desktop-titlebar__button"
          data-window-control
          onClick={() => runWindowAction(onMaximize)}
          type="button"
        >
          <Maximize2 aria-hidden />
        </button>
        <button
          aria-label={t("desktop.titlebar.close")}
          className="desktop-titlebar__button desktop-titlebar__button--close"
          data-window-control
          onClick={() => runWindowAction(onClose)}
          type="button"
        >
          <X aria-hidden />
        </button>
      </div>
    </header>
  );
}

async function bridgeHealthReady(bridgeUrl: string) {
  if (!bridgeUrl) {
    return false;
  }
  try {
    const response = await fetch(`${bridgeUrl.replace(/\/$/, "")}/api/health`, { cache: "no-store" });
    if (!response.ok) {
      return false;
    }
    const payload = await response.json().catch(() => null);
    return payload?.ok === true;
  } catch (error) {
    if (isDesktopBridgeConnectionError(error)) {
      void writeDesktopRestartDebugLog(
        `DesktopRuntimeGate health fetch bridge error: ${desktopRestartErrorMessage(error)}`,
      );
    }
    return false;
  }
}

function DesktopRuntimeGate({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [runtime, setRuntime] = useState<DesktopRuntimeState>({
    bridgeUrl: "",
    candidates: [],
    status: "checking",
  });
  const [runtimeProgress, setRuntimeProgress] = useState<DesktopRuntimeProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [commandCopied, setCommandCopied] = useState(false);
  const autoRepairKeys = useRef(new Set<string>());

  useEffect(() => {
    let stopped = false;
    let timer = 0;

    const refresh = async () => {
      try {
        const next = await getDesktopRuntimeState();
        if (stopped) {
          return;
        }
        if (next.status === "ready" && !(await bridgeHealthReady(next.bridgeUrl))) {
          if (!stopped) {
            setRuntime({
              ...next,
              message: t("desktop.runtime.waitingBridge"),
              status: "checking",
            });
            timer = window.setTimeout(refresh, 500);
          }
          return;
        }
        setRuntime(next);
        if (next.status === "checking" || next.status === "updating") {
          timer = window.setTimeout(refresh, 700);
        }
      } catch (error) {
        if (stopped) {
          return;
        }
        if (isDesktopRestarting()) {
          const message = desktopRestartErrorMessage(error);
          void writeDesktopRestartDebugLog(`DesktopRuntimeGate suppressed restart error: ${message}`);
          return;
        }
        if (isDesktopBridgeConnectionError(error)) {
          void writeDesktopRestartDebugLog(
            `DesktopRuntimeGate displayed bridge error: ${desktopRestartErrorMessage(error)}`,
          );
        }
        if (!stopped) {
          setRuntime({
            bridgeUrl: "",
            candidates: [],
            message: desktopRestartErrorMessage(error),
            status: "error",
          });
        }
      }
    };

    void refresh();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    let stopped = false;
    let dispose: (() => void) | null = null;
    void onDesktopRuntimeProgress((progress) => {
      if (!stopped) {
        setRuntimeProgress((current) => appendRuntimeProgressLog(current, progress));
      }
    })
      .then((unlisten) => {
        if (stopped) {
          unlisten();
          return;
        }
        dispose = unlisten;
      })
      .catch((error) => {
        console.error("Desktop runtime progress listener failed", error);
      });
    return () => {
      stopped = true;
      dispose?.();
    };
  }, []);

  const handleRepairCandidate = useCallback(async (candidateId: string, action: DesktopRuntimeRepairAction) => {
    setBusy(true);
    setRuntime((current) => ({ ...current, status: "updating" }));
    try {
      setRuntime(await repairDesktopRuntime(candidateId, action));
    } catch (error) {
      if (isDesktopBridgeConnectionError(error)) {
        void writeDesktopRestartDebugLog(
          `DesktopRuntimeGate repair displayed bridge error: ${desktopRestartErrorMessage(error)}`,
        );
      }
      const message = desktopRestartErrorMessage(error);
      try {
        const failedRuntime = await getDesktopRuntimeState();
        setRuntime({
          ...failedRuntime,
          message: failedRuntime.message || message,
          status: "error",
        });
      } catch {
        setRuntime((current) => ({
          ...current,
          message,
          status: "error",
        }));
      }
    } finally {
      setBusy(false);
    }
  }, []);

  const handleCopyManualInstallCommand = useCallback(async () => {
    if (!runtime.manualInstallCommand || !navigator.clipboard?.writeText) {
      return;
    }
    try {
      await navigator.clipboard.writeText(runtime.manualInstallCommand);
      setCommandCopied(true);
    } catch (error) {
      console.error("Copy runtime dependency command failed", error);
    }
  }, [runtime.manualInstallCommand]);

  useEffect(() => {
    setCommandCopied(false);
  }, [runtime.manualInstallCommand]);

  useEffect(() => {
    if (
      busy ||
      runtime.manualInstallCommand ||
      runtime.status === "checking" ||
      runtime.status === "updating" ||
      runtime.status === "ready"
    ) {
      return;
    }
    const candidate = runtime.candidates?.find((candidate) => candidate.selected) ?? runtime.candidates?.[0];
    if (!candidate || candidate.status !== "missingCoreDeps") {
      return;
    }
    if (!candidate.managed || !candidate.repairActions.includes("installRuntimeDeps")) {
      return;
    }
    const missing = [...candidate.missingPackages, ...candidate.missingImports].filter(Boolean).sort();
    const repairKey = `${candidate.id}:${missing.join(",")}`;
    if (autoRepairKeys.current.has(repairKey)) {
      return;
    }
    autoRepairKeys.current.add(repairKey);
    void handleRepairCandidate(candidate.id, "installRuntimeDeps");
  }, [busy, handleRepairCandidate, runtime]);

  if (runtime.status === "ready") {
    return <>{children}</>;
  }

  const detail = runtime.message || t("desktop.runtime.defaultDetail");
  const runtimeCandidate = runtime.candidates?.find((candidate) => candidate.selected) ?? runtime.candidates?.[0];
  const canInstallDeps = runtimeCandidate?.repairActions.includes("installRuntimeDeps") ?? false;
  const canRetryStart = runtimeCandidate?.repairActions.includes("start") ?? false;
  const isBridgeStartError = runtime.status === "error" && runtimeCandidate?.status === "ready" && !canInstallDeps;
  const showRuntimeProgress =
    Boolean(runtimeProgress) &&
    (runtime.status === "checking" ||
      runtime.status === "updating" ||
      runtimeProgress?.phase === "installingDeps" ||
      (runtimeProgress?.logLines?.length ?? 0) > 0);
  const title =
    runtime.status === "checking"
      ? t("desktop.runtime.checking")
      : runtime.status === "updating"
        ? t("desktop.runtime.updating")
        : isBridgeStartError
          ? t("desktop.runtime.startFailed")
          : t("desktop.runtime.required");

  return (
    <main className="desktop-runtime">
      <section className="desktop-runtime__panel" aria-live="polite">
        <div className="desktop-runtime__status">
          <span aria-hidden className="desktop-runtime__pulse" />
          <div>
            <p className="desktop-runtime__eyebrow">{t("desktop.runtime.eyebrow")}</p>
            <h1 className="desktop-runtime__title">{title}</h1>
          </div>
        </div>
        <p className="desktop-runtime__message">{detail}</p>
        {showRuntimeProgress && runtimeProgress ? <RuntimeProgressPanel progress={runtimeProgress} /> : null}
        {runtimeCandidate ? (
          <div className="desktop-runtime__runtime">
            <span>{t("desktop.runtime.candidatePath")}</span>
            <code>{runtimeCandidate.displayPath ?? runtimeCandidate.path}</code>
          </div>
        ) : null}
        {runtime.manualInstallCommand ? (
          <div className="desktop-runtime__manual-install">
            <div className="desktop-runtime__manual-install-header">
              <div>
                <strong>{t("desktop.runtime.manualInstallTitle")}</strong>
                <p>{t("desktop.runtime.manualInstallHint")}</p>
              </div>
              <Button
                aria-label={t("desktop.runtime.copyCommand")}
                icon={commandCopied ? <Check aria-hidden /> : <Copy aria-hidden />}
                onClick={handleCopyManualInstallCommand}
              >
                {t(commandCopied ? "desktop.runtime.commandCopied" : "desktop.runtime.copyCommand")}
              </Button>
            </div>
            <code>{runtime.manualInstallCommand}</code>
          </div>
        ) : null}
        {runtimeCandidate && canInstallDeps ? (
          <div className="desktop-runtime__actions">
            <Button
              disabled={busy}
              onClick={() => handleRepairCandidate(runtimeCandidate.id, "installRuntimeDeps")}
              variant="primary"
            >
              {t("desktop.runtime.installDepsButton")}
            </Button>
          </div>
        ) : runtimeCandidate && isBridgeStartError && canRetryStart ? (
          <div className="desktop-runtime__actions">
            <Button
              disabled={busy}
              onClick={() => handleRepairCandidate(runtimeCandidate.id, "start")}
              variant="primary"
            >
              {t("desktop.runtime.retryStartButton")}
            </Button>
          </div>
        ) : null}
      </section>
    </main>
  );
}

export function DesktopChrome({ children }: { children: ReactNode }) {
  const desktop = useMemo(() => isTauriDesktop(), []);
  const location = useLocation();
  const standaloneChatRoute = location.pathname === "/chat" || location.pathname === "/chat-stage";

  if (!desktop) {
    return <>{children}</>;
  }

  if (standaloneChatRoute) {
    return (
      <>
        <DesktopCloseDialog />
        <ProjectRootGate>{children}</ProjectRootGate>
      </>
    );
  }

  return (
    <div className="desktop-frame">
      <DesktopCloseDialog />
      <DesktopTitleBar />
      <div className="desktop-frame__content">
        <ProjectRootGate>
          <DesktopRuntimeGate>{children}</DesktopRuntimeGate>
        </ProjectRootGate>
      </div>
    </div>
  );
}
