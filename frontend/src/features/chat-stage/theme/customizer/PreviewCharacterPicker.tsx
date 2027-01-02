import { UserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useI18n } from "../../../../shared/i18n";
import type { PreviewCharacterState } from "./usePreviewCharacter";

/** Picks whose picture stands in the preview, and shows the check that decides whether it can. */
export function PreviewCharacterPicker({ state }: { state: PreviewCharacterState }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const { check } = state;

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

  const usable = check !== null && check.problem === null;

  return (
    <div className="chat-theme-preview__backdrop-picker" ref={rootRef}>
      <button
        aria-expanded={open}
        aria-haspopup="dialog"
        className={`chat-theme-preview__backdrop-button${open ? " is-active" : ""}`}
        data-preview-character-button
        onClick={() => setOpen((prev) => !prev)}
        type="button"
      >
        <UserRound aria-hidden size={15} />
        <span>{t("chat.theme.customizer.characterPicker")}</span>
      </button>
      {open ? (
        <div
          aria-label={t("chat.theme.customizer.characterPicker")}
          className="chat-theme-preview__backdrop-grid chat-theme-preview__character-panel"
          role="dialog"
        >
          <div className="chat-theme-preview__character-list" role="listbox">
            <button
              aria-selected={state.selected === null}
              className="chat-theme-preview__character-option"
              onClick={() => state.select(null)}
              role="option"
              type="button"
            >
              {t("chat.theme.customizer.characterDefault")}
            </button>
            {state.characterNames.map((item) => (
              <button
                aria-selected={state.selected === item.name}
                className="chat-theme-preview__character-option"
                key={item.name}
                onClick={() => state.select(item.name)}
                role="option"
                type="button"
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="chat-theme-preview__character-check" data-check={usable ? "ok" : "fallback"}>
            <strong>{t("chat.theme.customizer.characterCheckTitle")}</strong>
            {check === null ? (
              <p>{t("chat.theme.customizer.characterCheckDefault")}</p>
            ) : (
              <>
                <p>
                  {check.name} · {t("chat.theme.customizer.characterCheckSprites", { count: check.spriteCount })} ·{" "}
                  {t("chat.theme.customizer.characterCheckOutfits", { count: check.groups.length })}
                </p>
                <p className="chat-theme-preview__character-verdict">
                  {usable
                    ? t("chat.theme.customizer.characterCheckOk")
                    : t(`chat.theme.customizer.characterProblem.${check.problem ?? "missing"}`)}
                </p>
              </>
            )}
            {usable && check.groups.length > 1 ? (
              <div
                aria-label={t("chat.actionBar.outfit")}
                className="chat-theme-preview__character-outfits"
                role="group"
              >
                {check.groups.map((group) => (
                  <button
                    aria-pressed={group === state.outfit}
                    className="chat-theme-preview__character-option"
                    data-preview-outfit={group}
                    key={group}
                    onClick={() => state.setOutfit(group)}
                    type="button"
                  >
                    {group}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
