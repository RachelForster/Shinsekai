import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { useI18n } from "../i18n";
import { RegionScreenshotWorkspace } from "./RegionScreenshotWorkspace";
import type { InitialDisplayCapture, RegionScreenshotConfirmMeta } from "./useRegionScreenshot";

export interface RegionScreenshotDialogProps {
  externalStream?: MediaStream | null;
  filenamePrefix?: string;
  initialCapture?: InitialDisplayCapture | null;
  maxBytes?: number;
  maxOutputSide?: number;
  onClose: () => void;
  onConfirm: (file: File, meta: RegionScreenshotConfirmMeta) => void;
  open: boolean;
  title?: string;
}

export function RegionScreenshotDialog({
  externalStream,
  filenamePrefix,
  initialCapture = null,
  maxBytes,
  maxOutputSide,
  onClose,
  onConfirm,
  open,
  title,
}: RegionScreenshotDialogProps) {
  const { t } = useI18n();
  const overlayRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const timer = window.setTimeout(() => {
      overlayRef.current?.focus({ preventScroll: true });
    }, 0);
    return () => {
      window.clearTimeout(timer);
      previous?.focus({ preventScroll: true });
    };
  }, [open]);

  if (!open) {
    return null;
  }

  return createPortal(
    <section
      aria-label={title ?? t("screenshot.title")}
      aria-modal="true"
      className="region-screenshot-overlay"
      data-chat-stage-hitbox="true"
      onMouseDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      ref={overlayRef}
      role="dialog"
      tabIndex={-1}
    >
      <RegionScreenshotWorkspace
        externalStream={externalStream}
        filenamePrefix={filenamePrefix}
        fullscreen
        initialCapture={initialCapture}
        maxBytes={maxBytes}
        maxOutputSide={maxOutputSide}
        onClose={onClose}
        onConfirm={onConfirm}
        open={open}
      />
    </section>,
    document.body,
  );
}
