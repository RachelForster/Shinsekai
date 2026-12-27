import type { ButtonHTMLAttributes, ReactNode } from "react";

import "./CharacterMobileBarButton.css";

interface CharacterMobileBarButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode;
  label: string;
}

/** A round 48 px icon button for the phone's title bar. */
export function CharacterMobileBarButton({ children, label, ...props }: CharacterMobileBarButtonProps) {
  return (
    <button aria-label={label} className="character-mobile-bar-button" type="button" {...props}>
      {children}
    </button>
  );
}
