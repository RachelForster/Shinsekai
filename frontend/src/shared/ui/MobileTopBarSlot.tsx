import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useIsPhoneViewport } from "../hooks/useIsPhoneViewport";

export const MOBILE_TOP_BAR_TITLE_SLOT_ID = "mobile-top-bar-title-slot";
export const MOBILE_TOP_BAR_END_SLOT_ID = "mobile-top-bar-end-slot";

interface MobileTopBarSlotProps {
  children: ReactNode;
  /** "end" adds buttons at the right of the bar; "title" replaces the bar's own title. */
  slot: "end" | "title";
}

/**
 * Lets a page put its own content into the phone's title bar.
 * It draws nothing on a wide screen, where that bar does not exist.
 */
export function MobileTopBarSlot({ children, slot }: MobileTopBarSlotProps) {
  const isPhone = useIsPhoneViewport();
  const [target, setTarget] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setTarget(
      isPhone
        ? document.getElementById(slot === "end" ? MOBILE_TOP_BAR_END_SLOT_ID : MOBILE_TOP_BAR_TITLE_SLOT_ID)
        : null,
    );
  }, [isPhone, slot]);

  return target ? createPortal(children, target) : null;
}
