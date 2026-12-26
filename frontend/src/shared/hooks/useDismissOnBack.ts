import { useEffect, useRef } from "react";

import { holdAndroidBackButton } from "../desktop/androidBackButton";

/** Closes an open sheet or dialog with the Android back button. */
export function useDismissOnBack(open: boolean, onDismiss: () => void) {
  const dismissRef = useRef(onDismiss);
  useEffect(() => {
    dismissRef.current = onDismiss;
  });

  useEffect(() => (open ? holdAndroidBackButton(() => dismissRef.current()) : undefined), [open]);
}
