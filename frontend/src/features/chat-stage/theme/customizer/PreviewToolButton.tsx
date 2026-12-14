import type { ReactNode } from "react";

/** An icon-only switch or action in the preview's header; its name shows as a tooltip. */
export function PreviewToolButton({
  active,
  icon,
  label,
  onClick,
}: {
  /** Leave out for a plain action; give it for a switch. */
  active?: boolean;
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      aria-label={label}
      aria-pressed={active}
      className={`chat-theme-preview__tool${active ? " is-active" : ""}`}
      onClick={onClick}
      title={label}
      type="button"
    >
      {icon}
    </button>
  );
}
