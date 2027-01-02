import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";

import { useDismissOnBack } from "../hooks/useDismissOnBack";
import "./BottomSheet.css";

interface BottomSheetProps {
  children: ReactNode;
  className?: string;
  /** Read out for the backdrop, which closes the sheet when tapped. */
  closeLabel: string;
  onClose: () => void;
  open: boolean;
  /** Shown as the sheet's heading; without it, `ariaLabel` names the sheet. */
  title?: string;
  ariaLabel?: string;
}

/** A panel that slides up from the bottom edge: the phone's place for menus and pickers. */
export function BottomSheet({
  ariaLabel,
  children,
  className = "",
  closeLabel,
  onClose,
  open,
  title,
}: BottomSheetProps) {
  const titleId = useId();
  const sheetRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  useDismissOnBack(open, onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Depends on `open` alone: a parent that re-renders while the sheet is open must not move the focus.
  useEffect(() => {
    if (!open) {
      return;
    }
    const close = () => onCloseRef.current();
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const timer = window.setTimeout(() => sheetRef.current?.focus({ preventScroll: true }), 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    // In a browser, going back changes the screen behind the sheet.
    window.addEventListener("popstate", close);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("popstate", close);
      previous?.focus({ preventScroll: true });
    };
  }, [open]);

  if (!open) {
    return null;
  }

  return createPortal(
    <div className="bottom-sheet-backdrop">
      <button aria-label={closeLabel} className="bottom-sheet-backdrop__dismiss" onClick={onClose} type="button" />
      <section
        aria-label={title ? undefined : ariaLabel}
        aria-labelledby={title ? titleId : undefined}
        aria-modal="true"
        className={["bottom-sheet", className].filter(Boolean).join(" ")}
        ref={sheetRef}
        role="dialog"
        tabIndex={-1}
      >
        <div aria-hidden className="bottom-sheet__handle" />
        {title ? (
          <h2 className="bottom-sheet__title" id={titleId}>
            {title}
          </h2>
        ) : null}
        {children}
      </section>
    </div>,
    document.body,
  );
}

interface BottomSheetActionProps {
  danger?: boolean;
  description?: string;
  disabled?: boolean;
  icon?: ReactNode;
  label: string;
  onClick: () => void;
  /** Marks the row that is the current choice, in a sheet that picks one of several. */
  selected?: boolean;
}

/** One full-width row of a sheet. Put destructive rows last, after a `BottomSheetDivider`. */
export function BottomSheetAction({
  danger = false,
  description,
  disabled,
  icon,
  label,
  onClick,
  selected,
}: BottomSheetActionProps) {
  return (
    <button
      aria-current={selected ? "true" : undefined}
      className={["bottom-sheet__action", danger ? "bottom-sheet__action--danger" : ""].filter(Boolean).join(" ")}
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      {icon ? (
        <span aria-hidden className="bottom-sheet__action-icon">
          {icon}
        </span>
      ) : null}
      <span className="bottom-sheet__action-text">
        <span className="bottom-sheet__action-label">{label}</span>
        {description ? <span className="bottom-sheet__action-description">{description}</span> : null}
      </span>
    </button>
  );
}

export function BottomSheetDivider() {
  return <div aria-hidden className="bottom-sheet__divider" />;
}
