import { useState } from "react";

import { useIsPhoneViewport } from "../../shared/hooks/useIsPhoneViewport";

export type SetupLayout = "phone" | "wide";

/**
 * Which set of screens an open chat setup uses, decided once when it opens.
 *
 * Turning a phone or resizing the window changes the width, but the cast, the book, the casting and the edits live
 * inside the screens they were made in. Swapping the screens would throw them away, so the set stays until the
 * setup is left; its styles follow the width.
 *
 * @param setupKey Names the setup that is open; empty while none is.
 */
export function useSetupLayout(setupKey: string): SetupLayout {
  const now: SetupLayout = useIsPhoneViewport() ? "phone" : "wide";
  const [opened, setOpened] = useState({ layout: now, setupKey });
  if (opened.setupKey !== setupKey) {
    setOpened({ layout: now, setupKey });
    return now;
  }
  return setupKey ? opened.layout : now;
}
