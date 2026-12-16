import { Clapperboard } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useI18n } from "../../../../shared/i18n";

const MODES = [
  { id: "dialog", labelKey: "chat.theme.customizer.previewDialog" },
  { id: "narration", labelKey: "chat.theme.customizer.previewModeNarration" },
  { id: "options", labelKey: "chat.theme.customizer.previewOptions" },
  { id: "full", labelKey: "chat.theme.customizer.previewModeFull" },
] as const;

export type PreviewModeId = (typeof MODES)[number]["id"];

/** What the preview is showing (dialog, narration, options or everything), behind one button. */
export function PreviewModePicker({
  onChange,
  value,
}: {
  onChange: (mode: PreviewModeId) => void;
  value: PreviewModeId;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return (
    <div className="chat-theme-preview__backdrop-picker" ref={rootRef}>
      <button
        aria-expanded={open}
        aria-haspopup="listbox"
        className={`chat-theme-preview__backdrop-button${open ? " is-active" : ""}`}
        data-preview-mode-button={value}
        onClick={() => setOpen((prev) => !prev)}
        type="button"
      >
        <Clapperboard aria-hidden size={15} />
        <span>{t("chat.theme.customizer.modePicker")}</span>
      </button>
      {open ? (
        <div
          aria-label={t("chat.theme.customizer.modePicker")}
          className="chat-theme-preview__backdrop-grid chat-theme-preview__character-panel chat-theme-preview__mode-panel"
          role="listbox"
        >
          {MODES.map((mode) => (
            <button
              aria-selected={mode.id === value}
              className="chat-theme-preview__character-option"
              data-preview-mode={mode.id}
              key={mode.id}
              onClick={() => {
                onChange(mode.id);
                setOpen(false);
              }}
              role="option"
              type="button"
            >
              {t(mode.labelKey)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
