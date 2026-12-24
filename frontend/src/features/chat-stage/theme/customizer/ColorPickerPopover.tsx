import { Pipette, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

import { useI18n } from "../../../../shared/i18n";
import { IconButton, TextInput } from "../../../../shared/ui";
import { COLOR_QUICK_SWATCHES, hexToHsv, hsvToHex, parseColorAlpha, type HsvColor } from "./colorFormat";
import "./color-picker-popover.css";

interface EyeDropperResult {
  sRGBHex: string;
}

interface EyeDropperCtor {
  new (): { open: () => Promise<EyeDropperResult> };
}

interface ColorPickerPopoverProps {
  allowAlpha: boolean;
  alpha: number;
  anchorRef: RefObject<HTMLElement | null>;
  fallback: string;
  hex: string;
  label: string;
  onChange: (hex: string, alpha: number) => void;
  onClose: () => void;
  open: boolean;
  rawValue: string;
}

const POPOVER_WIDTH = 256;

export function ColorPickerPopover({
  allowAlpha,
  alpha,
  anchorRef,
  fallback,
  hex,
  label,
  onChange,
  onClose,
  open,
  rawValue,
}: ColorPickerPopoverProps) {
  const { t } = useI18n();
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const planeRef = useRef<HTMLDivElement | null>(null);
  const draggingPlaneRef = useRef(false);
  const [hsv, setHsv] = useState<HsvColor>(() => hexToHsv(hex));
  const [hexDraft, setHexDraft] = useState(hex);
  const [coords, setCoords] = useState<{ left: number; top: number }>({ left: 16, top: 16 });

  useEffect(() => {
    if (!open || draggingPlaneRef.current) {
      return;
    }
    setHsv((prev) => {
      const next = hexToHsv(hex);
      return next.s === 0 || next.v === 0 ? { ...next, h: prev.h } : next;
    });
    setHexDraft(hex);
  }, [hex, open]);

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor || typeof window === "undefined") {
      return;
    }
    const rect = anchor.getBoundingClientRect();
    const popHeight = popoverRef.current?.offsetHeight || (allowAlpha ? 332 : 296);
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const preferAbove = spaceBelow < popHeight && rect.top > popHeight + 16;
    const rawTop = preferAbove ? rect.top - popHeight - 8 : rect.bottom + 8;
    const top = Math.max(12, Math.min(window.innerHeight - popHeight - 12, rawTop));
    const left = Math.max(12, Math.min(window.innerWidth - POPOVER_WIDTH - 12, rect.left));
    setCoords({ left: Math.round(left), top: Math.round(top) });
  }, [allowAlpha, anchorRef]);

  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) {
        return;
      }
      if (popoverRef.current?.contains(target) || anchorRef.current?.contains(target)) {
        return;
      }
      onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [anchorRef, onClose, open]);

  if (!open || typeof document === "undefined") {
    return null;
  }

  const commitHsv = (nextHsv: HsvColor, nextAlpha = alpha) => {
    setHsv(nextHsv);
    const nextHex = hsvToHex(nextHsv.h, nextHsv.s, nextHsv.v);
    setHexDraft(nextHex);
    onChange(nextHex, nextAlpha);
  };

  const applyPlanePoint = (clientX: number, clientY: number) => {
    const plane = planeRef.current;
    if (!plane) {
      return;
    }
    const rect = plane.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    const s = Math.max(0, Math.min(1, (clientX - rect.left) / width));
    const v = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / height));
    commitHsv({ h: hsv.h, s, v });
  };

  const handlePlanePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    draggingPlaneRef.current = true;
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // Ignore synthetic events in tests without active pointer IDs.
    }
    applyPlanePoint(event.clientX, event.clientY);
  };

  const handlePlanePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingPlaneRef.current) {
      return;
    }
    applyPlanePoint(event.clientX, event.clientY);
  };

  const handlePlanePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    draggingPlaneRef.current = false;
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      // Ignore synthetic events.
    }
  };

  const eyeDropperCtor =
    typeof window !== "undefined" ? (window as Window & { EyeDropper?: EyeDropperCtor }).EyeDropper : undefined;

  const handleEyeDropper = async () => {
    if (!eyeDropperCtor) {
      return;
    }
    try {
      const picked = await new eyeDropperCtor().open();
      if (picked?.sRGBHex) {
        const parsedPick = parseColorAlpha(picked.sRGBHex, fallback);
        setHsv(hexToHsv(parsedPick.hex));
        setHexDraft(parsedPick.hex);
        onChange(parsedPick.hex, alpha);
      }
    } catch {
      // User dismissed browser eyedropper.
    }
  };

  const hueColor = hsvToHex(hsv.h, 1, 1);
  const previewCss = rawValue.trim() || hex;

  return createPortal(
    <div
      aria-label={t("chat.theme.customizer.colorPickerTitle", { label })}
      className="chat-theme-color-popover"
      ref={popoverRef}
      role="dialog"
      style={{ left: `${coords.left}px`, top: `${coords.top}px` } as CSSProperties}
    >
      <div className="chat-theme-color-popover__head">
        <span>{t("chat.theme.customizer.colorPickerTitle", { label })}</span>
        <div className="chat-theme-color-popover__head-actions">
          {eyeDropperCtor ? (
            <IconButton
              label={t("chat.theme.customizer.colorPickerEyedropper")}
              onClick={() => void handleEyeDropper()}
            >
              <Pipette aria-hidden size={14} />
            </IconButton>
          ) : null}
          <IconButton label={t("common.close")} onClick={onClose}>
            <X aria-hidden size={14} />
          </IconButton>
        </div>
      </div>

      <div
        className="chat-theme-color-popover__sv"
        onPointerCancel={handlePlanePointerUp}
        onPointerDown={handlePlanePointerDown}
        onPointerMove={handlePlanePointerMove}
        onPointerUp={handlePlanePointerUp}
        ref={planeRef}
        style={{ backgroundColor: hueColor }}
      >
        <div className="chat-theme-color-popover__sv-white" />
        <div className="chat-theme-color-popover__sv-black" />
        <span
          className="chat-theme-color-popover__sv-thumb"
          style={{ left: `${Math.round(hsv.s * 1000) / 10}%`, top: `${Math.round((1 - hsv.v) * 1000) / 10}%` }}
        />
      </div>

      <label className="chat-theme-color-popover__slider-row">
        <span>{t("chat.theme.customizer.colorPickerHue")}</span>
        <input
          aria-label={t("chat.theme.customizer.colorPickerHue")}
          className="chat-theme-color-popover__hue"
          max={360}
          min={0}
          onChange={(event) => commitHsv({ ...hsv, h: Number(event.target.value) })}
          onPointerDown={() => window.getSelection()?.removeAllRanges()}
          type="range"
          value={Math.round(hsv.h)}
        />
      </label>

      {allowAlpha ? (
        <label className="chat-theme-color-popover__slider-row">
          <span>{t("chat.theme.customizer.opacityLabel")}</span>
          <input
            aria-label={`${label} ${t("chat.theme.customizer.opacityLabel")} popover`}
            className="chat-theme-color-popover__alpha"
            max={1}
            min={0}
            onChange={(event) => onChange(hex, Number(event.target.value))}
            onPointerDown={() => window.getSelection()?.removeAllRanges()}
            step={0.01}
            style={{ "--popover-alpha-hex": hex } as CSSProperties}
            type="range"
            value={alpha}
          />
        </label>
      ) : null}

      <div className="chat-theme-color-popover__swatches" aria-label={t("chat.theme.customizer.colorPickerSwatches")}>
        {COLOR_QUICK_SWATCHES.map((swatch) => {
          const active = hex.toLowerCase() === swatch.toLowerCase();
          return (
            <button
              aria-label={swatch}
              aria-pressed={active}
              className={`chat-theme-color-popover__swatch-btn${active ? " is-active" : ""}`}
              key={swatch}
              onClick={() => {
                setHsv(hexToHsv(swatch));
                setHexDraft(swatch);
                onChange(swatch, alpha);
              }}
              style={{ backgroundColor: swatch }}
              type="button"
            />
          );
        })}
      </div>

      <div className="chat-theme-color-popover__footer">
        <span className="chat-theme-color-popover__preview-chip">
          <span style={{ backgroundColor: previewCss }} />
        </span>
        <TextInput
          aria-label={`${label} hex`}
          onChange={(event) => {
            const next = event.target.value;
            setHexDraft(next);
            const parsed = parseColorAlpha(next, fallback);
            if (parsed.valid) {
              setHsv(hexToHsv(parsed.hex));
              onChange(parsed.hex, next.includes("rgb") || next.length === 9 ? parsed.alpha : alpha);
            }
          }}
          value={hexDraft}
        />
      </div>
    </div>,
    document.body,
  );
}
