import { useEffect } from "react";
import { Check, LoaderCircle, Maximize2, MonitorOff, RefreshCw, RotateCcw, X } from "lucide-react";

import { useI18n } from "../i18n";
import { isScreenCaptureSupported } from "../media/screenCapture";
import { Button } from "./Button";
import { ScreenRegionSelector } from "./ScreenRegionSelector";
import {
  useRegionScreenshot,
  type InitialDisplayCapture,
  type RegionScreenshotConfirmMeta,
} from "./useRegionScreenshot";
import "./RegionScreenshotWorkspace.css";

export interface RegionScreenshotWorkspaceProps {
  externalStream?: MediaStream | null;
  filenamePrefix?: string;
  fullscreen?: boolean;
  initialCapture?: InitialDisplayCapture | null;
  maxBytes?: number;
  maxOutputSide?: number;
  onClose: () => void;
  onConfirm: (file: File, meta: RegionScreenshotConfirmMeta) => void;
  open: boolean;
}

export function RegionScreenshotWorkspace({
  externalStream = null,
  filenamePrefix,
  fullscreen = true,
  initialCapture = null,
  maxBytes,
  maxOutputSide,
  onClose,
  onConfirm,
  open,
}: RegionScreenshotWorkspaceProps) {
  const { t } = useI18n();
  const {
    clearSelection,
    confirmSelection,
    confirming,
    cropErrorKey,
    errorKey,
    frame,
    hasUsableSelection,
    phase,
    reselectSource,
    reselecting,
    retry,
    selectFullFrame,
    selection,
    setSelection,
    showCapturingIndicator,
  } = useRegionScreenshot({
    externalStream,
    filenamePrefix,
    initialCapture,
    maxBytes,
    maxOutputSide,
    onClose,
    onConfirm,
    open,
  });

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (
        event.defaultPrevented ||
        event.key !== "Enter" ||
        phase !== "selecting" ||
        !hasUsableSelection ||
        confirming ||
        reselecting
      ) {
        return;
      }
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest("button, a, input, textarea, select")) {
        return;
      }
      event.preventDefault();
      void confirmSelection();
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [confirmSelection, confirming, hasUsableSelection, onClose, open, phase, reselecting]);

  const canReselectSource = isScreenCaptureSupported();

  return (
    <div
      className="region-screenshot"
      data-capturing-visible={showCapturingIndicator ? "true" : "false"}
      data-fullscreen={fullscreen ? "true" : "false"}
      data-phase={phase}
    >
      {phase === "capturing" && showCapturingIndicator ? (
        <div className="region-screenshot__capturing-shell">
          <div className="region-screenshot__status-card" role="status">
            <LoaderCircle aria-hidden className="region-screenshot__spinner" />
            <span>{t("screenshot.capturing")}</span>
            <Button onClick={onClose} variant="ghost">
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      ) : null}

      {phase === "selecting" && frame ? (
        <div className="region-screenshot__stage" data-fullscreen={fullscreen ? "true" : "false"}>
          <div className="region-screenshot__selector-wrap">
            <ScreenRegionSelector
              ariaLabel={t("screenshot.regionArea")}
              emptyHint={t("screenshot.emptyHint")}
              fullscreen={fullscreen}
              imageAlt={t("screenshot.previewAlt")}
              imageHeight={frame.height}
              imageWidth={frame.width}
              onConfirmSelection={() => void confirmSelection()}
              onContextMenuCancel={fullscreen ? onClose : undefined}
              onSelectionChange={setSelection}
              previewUrl={frame.previewUrl}
              selection={selection}
            />
            {reselecting ? (
              <div className="region-screenshot__status-overlay" role="status">
                <LoaderCircle aria-hidden className="region-screenshot__spinner" />
                <span>{t("screenshot.capturing")}</span>
              </div>
            ) : null}
          </div>

          {fullscreen && hasUsableSelection ? (
            <p className="region-screenshot__floating-hint">{t("screenshot.selectedHint")}</p>
          ) : null}
        </div>
      ) : null}

      {phase === "error" && errorKey ? (
        <div className="region-screenshot__error-shell">
          <div className="region-screenshot__error-card" role="alert">
            <MonitorOff aria-hidden className="region-screenshot__error-icon" />
            <p className="region-screenshot__error-text">{t(errorKey)}</p>
            <div className="region-screenshot__primary-actions">
              <Button onClick={onClose} variant="ghost">
                {t("common.cancel")}
              </Button>
              {errorKey !== "screenshot.errorUnsupported" ? (
                <Button icon={<RefreshCw aria-hidden className="button__icon" />} onClick={retry} variant="primary">
                  {t("screenshot.retry")}
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {phase === "selecting" ? (
        <div
          className="region-screenshot__toolbar-wrap"
          data-floating={fullscreen ? "true" : "false"}
          onContextMenu={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {!fullscreen ? (
            <p className="region-screenshot__hint">
              {t(hasUsableSelection ? "screenshot.selectedHint" : "screenshot.emptyHint")}
            </p>
          ) : null}
          {cropErrorKey ? (
            <p className="region-screenshot__inline-error" role="alert">
              {t(cropErrorKey)}
            </p>
          ) : null}
          <div className="region-screenshot__toolbar" data-floating={fullscreen ? "true" : "false"} role="toolbar">
            {canReselectSource ? (
              <Button
                disabled={reselecting || confirming}
                icon={<RefreshCw aria-hidden className="button__icon" />}
                onClick={() => void reselectSource()}
              >
                {t("screenshot.reselect")}
              </Button>
            ) : null}
            <Button
              disabled={reselecting || confirming}
              icon={<Maximize2 aria-hidden className="button__icon" />}
              onClick={selectFullFrame}
            >
              {t("screenshot.fullScreen")}
            </Button>
            <Button
              disabled={!selection || reselecting || confirming}
              icon={<RotateCcw aria-hidden className="button__icon" />}
              onClick={clearSelection}
              variant="ghost"
            >
              {t("screenshot.clearSelection")}
            </Button>
            <Button
              disabled={confirming}
              icon={<X aria-hidden className="button__icon" />}
              onClick={onClose}
              variant="ghost"
            >
              {t("common.cancel")}
            </Button>
            <Button
              disabled={!hasUsableSelection || reselecting}
              icon={<Check aria-hidden className="button__icon" />}
              loading={confirming}
              onClick={() => void confirmSelection()}
              variant="primary"
            >
              {t("screenshot.confirm")}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
