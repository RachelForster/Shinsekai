import { Ellipsis, LoaderCircle } from "lucide-react";
import { useState, type ReactNode } from "react";

import { BottomSheet } from "./BottomSheet";
import { MobileTopBarSlot } from "./MobileTopBarSlot";
import "./MobileDetailBar.css";

interface MobileDetailBarProps {
  /** What is running for this item, such as an export; shown in place of `status`. */
  busyLabel?: string;
  closeLabel: string;
  /** `BottomSheetAction` rows for the sheet behind the "more" button. */
  menu: (close: () => void) => ReactNode;
  menuLabel: string;
  name: string;
  /** A button beside the menu for a save that failed: the status line is too low to tap. */
  retry?: { label: string; onRetry: () => void };
  /** A short line under the name, such as the save status. */
  status?: ReactNode;
}

/** What a detail screen puts in the phone's title bar: the item's name, a status line, and a "more" menu. */
export function MobileDetailBar({ busyLabel, closeLabel, menu, menuLabel, name, retry, status }: MobileDetailBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = () => setMenuOpen(false);
  const statusLine = busyLabel ? (
    <span className="mobile-detail-bar__busy" role="status">
      <LoaderCircle aria-hidden className="button__spinner" />
      {busyLabel}
    </span>
  ) : (
    status
  );

  return (
    <>
      <MobileTopBarSlot slot="title">
        <h1 className="mobile-detail-bar__name">{name}</h1>
        {statusLine ? <div className="mobile-detail-bar__status">{statusLine}</div> : null}
      </MobileTopBarSlot>
      <MobileTopBarSlot slot="end">
        {retry ? (
          <button className="mobile-detail-bar__retry" onClick={retry.onRetry} type="button">
            {retry.label}
          </button>
        ) : null}
        <button
          aria-haspopup="dialog"
          aria-label={menuLabel}
          className="mobile-detail-bar__button"
          onClick={() => setMenuOpen(true)}
          type="button"
        >
          <Ellipsis aria-hidden />
        </button>
      </MobileTopBarSlot>
      <BottomSheet ariaLabel={menuLabel} closeLabel={closeLabel} onClose={closeMenu} open={menuOpen} title={name}>
        {menu(closeMenu)}
      </BottomSheet>
    </>
  );
}
