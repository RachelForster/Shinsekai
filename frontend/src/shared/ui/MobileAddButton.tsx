import { Image, LoaderCircle, MessageCircle, Palette, Plus, Sparkle, UserRound, type LucideIcon } from "lucide-react";

import "./MobileAddButton.css";

export type MobileAddKind = "background" | "character" | "chat" | "effect" | "theme";

const ADD_ICONS: Record<MobileAddKind, LucideIcon> = {
  background: Image,
  character: UserRound,
  chat: MessageCircle,
  effect: Sparkle,
  theme: Palette,
};

interface MobileAddButtonProps {
  /** Something the button started still runs, such as an import. */
  busy?: boolean;
  disabled?: boolean;
  kind: MobileAddKind;
  /** Read out for the button, which shows only a picture. */
  label: string;
  onClick: () => void;
  opensSheet?: boolean;
}

/** The phone's round add button: the picture says what gets added, the small plus says that it is new. */
export function MobileAddButton({ busy = false, disabled, kind, label, onClick, opensSheet }: MobileAddButtonProps) {
  const Icon = ADD_ICONS[kind];
  return (
    <button
      aria-busy={busy}
      aria-haspopup={opensSheet ? "dialog" : undefined}
      aria-label={label}
      className="button button--primary mobile-primary-action mobile-add-button"
      data-kind={kind}
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      {busy ? (
        <LoaderCircle aria-hidden className="button__spinner" />
      ) : (
        <span aria-hidden className="mobile-add-button__mark">
          <Icon className="mobile-add-button__icon" />
          <span className="mobile-add-button__plus">
            <Plus />
          </span>
        </span>
      )}
    </button>
  );
}
