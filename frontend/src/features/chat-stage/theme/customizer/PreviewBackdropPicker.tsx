import { Image as ImageIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useI18n } from "../../../../shared/i18n";
import { PREVIEW_BACKDROP_IDS, previewBackdropThumbUrl, type PreviewBackdropId } from "./previewBackdrops";

/** The preview's scene: one button that opens a 3×3 grid of pictures. */
export function PreviewBackdropPicker({
  onChange,
  value,
}: {
  onChange: (id: PreviewBackdropId) => void;
  value: PreviewBackdropId;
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
        aria-haspopup="dialog"
        className={`chat-theme-preview__backdrop-button${open ? " is-active" : ""}`}
        onClick={() => setOpen((prev) => !prev)}
        type="button"
      >
        <ImageIcon aria-hidden size={15} />
        <span>{t("chat.theme.customizer.backdropPicker")}</span>
      </button>
      {open ? (
        <div
          aria-label={t("chat.theme.customizer.backdropPicker")}
          className="chat-theme-preview__backdrop-grid"
          role="dialog"
        >
          {PREVIEW_BACKDROP_IDS.map((id) => {
            const name = t(`chat.theme.customizer.backdropScene.${id}`);
            return (
              <button
                aria-label={name}
                aria-pressed={id === value}
                className="chat-theme-preview__backdrop-option"
                key={id}
                onClick={() => {
                  onChange(id);
                  setOpen(false);
                }}
                title={name}
                type="button"
              >
                <img alt="" loading="lazy" src={previewBackdropThumbUrl(id)} />
                <span>{name}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
