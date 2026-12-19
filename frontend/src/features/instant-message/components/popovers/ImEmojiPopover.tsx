import { X } from "lucide-react";

import { useI18n } from "../../../../shared/i18n";
import { IconButton } from "../../../../shared/ui";

const QUICK_EMOJIS = [
  "\u{1F604}",
  "\u{1F60A}",
  "\u{1F602}",
  "\u{1F60D}",
  "\u{1F914}",
  "\u{1F62D}",
  "\u{1F633}",
  "\u{1F60E}",
  "\u{1F64F}",
  "\u{1F44D}",
  "\u{2764}\u{FE0F}",
  "\u{2728}",
  "\u{1F525}",
  "\u{1F389}",
  "\u{1F440}",
  "\u{1F634}",
  "(^_^)",
  "(>_<)",
  "(T_T)",
  "(*^_^*)",
] as const;

export interface ImEmojiPopoverProps {
  onClose: () => void;
  onInsertEmoji: (emoji: string) => void;
}

export function ImEmojiPopover({ onClose, onInsertEmoji }: ImEmojiPopoverProps) {
  const { t } = useI18n();

  return (
    <section
      aria-label={t("im.emoji.title")}
      className="im-popover im-emoji-popover"
      id="im-emoji-popover"
      role="dialog"
    >
      <header className="im-popover__header">
        <strong className="im-popover__title">{t("im.emoji.title")}</strong>
        <IconButton className="im-popover__close" label={t("common.close")} onClick={onClose}>
          <X aria-hidden size={14} />
        </IconButton>
      </header>

      <div className="im-popover__section">
        <div className="im-popover__section-label">{t("im.emoji.expressions")}</div>
        <div className="im-emoji-popover__grid">
          {QUICK_EMOJIS.map((emoji) => (
            <button
              className="im-emoji-popover__emoji-btn"
              key={emoji}
              onClick={() => onInsertEmoji(emoji)}
              type="button"
            >
              {emoji}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
