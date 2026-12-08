import { useEffect } from "react";
import { Check, LoaderCircle, Maximize2, MonitorOff, RefreshCw, RotateCcw } from "lucide-react";

import { useI18n } from "../i18n";
import { Button } from "./Button";
import { ScreenRegionSelector } from "./ScreenRegionSelector";
import { useRegionScreenshot, type RegionScreenshotConfirmMeta } from "./useRegionScreenshot";
import "./RegionScreenshotWorkspace.css";

export interface RegionScreenshotWorkspaceProps {
  externalStream?: MediaStream | null;
  filenamePrefix?: string;
  maxBytes?: number;
  maxOutputSide?: number;
  onClose: () => void;
  onConfirm: (file: File, meta: RegionScreenshotConfirmMeta) => void;
  open: boolean;
}

export function RegionScreenshotWorkspace({
  externalStream = null,
  filenamePrefix,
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
  } = useRegionScreenshot({
    externalStream,
    filenamePrefix,
    maxBytes,
    maxOutputSide,
    onClose,
    onConfirm,
    open,
  });

  useEffect(() => {
    if (!open || phase !== "selecting" || !hasUsableSelection || confirming || reselecting) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== "Enter") {
        return;
      }
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest("button, a, input, textarea, select")) {
        return;
      }
      event.preventDefault();
      void confirmSelection();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [confirmSelection, confirming, hasUsableSelection, open, phase, reselecting]);

  return (
    <div className="region-screenshot">
      <div className="region-screenshot__stage" data-phase={phase}>
        {phase === "capturing" ? (
          <div className="region-screenshot__status-state" role="status">
            <LoaderCircle aria-hidden className="region-screenshot__spinner" />
            <span>{t("screenshot.capturing")}</span>
          </div>
        ) : null}

        {phase === "selecting" && frame ? (
          <div className="region-screenshot__selector-wrap">
            <ScreenRegionSelector
              ariaLabel={t("screenshot.regionArea")}
              emptyHint={t("screenshot.emptyHint")}
              imageAlt={t("screenshot.previewAlt")}
              imageHeight={frame.height}
              imageWidth={frame.width}
              onConfirmSelection={() => void confirmSelection()}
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
        ) : null}

        {phase === "error" && errorKey ? (
          <div className="region-screenshot__error-state" role="alert">
            <MonitorOff aria-hidden className="region-screenshot__error-icon" />
            <p className="region-screenshot__error-text">{t(errorKey)}</p>
          </div>
        ) : null}
      </div>

      {phase === "selecting" ? (
        <p className="region-screenshot__hint">
          {t(hasUsableSelection ? "screenshot.selectedHint" : "screenshot.emptyHint")}
        </p>
      ) : null}

      {cropErrorKey ? (
        <p className="region-screenshot__inline-error" role="alert">
          {t(cropErrorKey)}
        </p>
      ) : null}

      <div className="region-screenshot__controls" data-phase={phase}>
        {phase === "selecting" ? (
          <>
            <div className="region-screenshot__secondary-actions">
              <Button
                disabled={reselecting || confirming}
                icon={<RefreshCw aria-hidden className="button__icon" />}
                onClick={() => void reselectSource()}
              >
                {t("screenshot.reselect")}
              </Button>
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
            </div>
            <div className="region-screenshot__primary-actions">
              <Button disabled={confirming} onClick={onClose} variant="ghost">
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
          </>
        ) : null}

        {phase === "capturing" ? (
          <div className="region-screenshot__primary-actions">
            <Button onClick={onClose} variant="ghost">
              {t("common.cancel")}
            </Button>
          </div>
        ) : null}

        {phase === "error" ? (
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
        ) : null}
      </div>
    </div>
  );
}
