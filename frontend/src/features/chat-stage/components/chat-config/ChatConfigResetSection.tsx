import { useState } from "react";
import { RotateCcw, Undo2 } from "lucide-react";

import { useI18n } from "../../../../shared/i18n";
import { Button } from "../../../../shared/ui";

export interface ChatConfigResetSectionProps {
  /** Resets the panel's settings and returns a function that puts them back. */
  onResetAll: () => () => void;
}

/**
 * One click puts the whole panel back to its defaults. A stray click here must cost nothing either, so
 * the reset can be undone until the panel closes.
 */
export function ChatConfigResetSection({ onResetAll }: ChatConfigResetSectionProps) {
  const { t } = useI18n();
  const [undo, setUndo] = useState<(() => void) | null>(null);

  const handleReset = () => {
    const nextUndo = onResetAll();
    // A second reset keeps the first undo: it is the one that leads back to the user's own settings.
    setUndo((current) => current ?? nextUndo);
  };

  const handleUndo = () => {
    undo?.();
    setUndo(null);
  };

  return (
    <section className="chat-config-dialog__section">
      <div className="chat-config-dialog__section-heading">
        <h3 className="chat-config-dialog__section-title">{t("chat.config.resetAllTitle")}</h3>
        <div className="chat-config-dialog__reset-actions">
          {undo ? (
            <Button
              className="chat-config-dialog__theme-reset"
              icon={<Undo2 aria-hidden className="button__icon" />}
              onClick={handleUndo}
              variant="ghost"
            >
              {t("chat.config.resetAllUndo")}
            </Button>
          ) : null}
          <Button
            className="chat-config-dialog__theme-reset"
            icon={<RotateCcw aria-hidden className="button__icon" />}
            onClick={handleReset}
            variant="ghost"
          >
            {t("chat.config.resetAll")}
          </Button>
        </div>
      </div>
      <p aria-live="polite" className="chat-config-dialog__help">
        {undo ? t("chat.config.resetAllDone") : t("chat.config.resetAllHelp")}
      </p>
    </section>
  );
}
