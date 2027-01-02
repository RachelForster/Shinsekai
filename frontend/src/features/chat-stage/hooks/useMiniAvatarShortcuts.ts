import { useEffect, useMemo, useRef } from "react";

import {
  onDesktopMiniAvatarInputShortcut,
  setDesktopChatWindowMiniInputShortcut,
} from "../../../shared/desktop/desktopApi";
import {
  DEFAULT_MINI_INPUT_SHORTCUT,
  formatMiniInputShortcut,
  matchesMiniInputShortcut,
  normalizeMiniInputShortcut,
} from "../miniInputShortcut";

interface UseMiniAvatarShortcutsOptions {
  locked: boolean;
  miniInputShortcut?: string;
  onTrigger: (fromGlobalDesktopEvent: boolean) => void;
  shortcutDisabled: boolean;
  standaloneDesktopWindow: boolean;
}

export function useMiniAvatarShortcuts({
  locked,
  miniInputShortcut = DEFAULT_MINI_INPUT_SHORTCUT,
  onTrigger,
  shortcutDisabled,
  standaloneDesktopWindow,
}: UseMiniAvatarShortcutsOptions) {
  const normalizedInputShortcut = useMemo(() => normalizeMiniInputShortcut(miniInputShortcut, ""), [miniInputShortcut]);
  const formattedInputShortcut = useMemo(
    () => formatMiniInputShortcut(normalizedInputShortcut),
    [normalizedInputShortcut],
  );

  useEffect(() => {
    if (!normalizedInputShortcut || locked || shortcutDisabled) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!matchesMiniInputShortcut(event, normalizedInputShortcut)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      onTrigger(false);
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [locked, normalizedInputShortcut, onTrigger, shortcutDisabled]);

  const onTriggerRef = useRef(onTrigger);
  onTriggerRef.current = onTrigger;

  useEffect(() => {
    if (!standaloneDesktopWindow) {
      return;
    }
    const activeShortcut = !locked && !shortcutDisabled && normalizedInputShortcut ? normalizedInputShortcut : null;
    let disposed = false;
    let unlisten: (() => void) | null = null;

    if (activeShortcut) {
      void onDesktopMiniAvatarInputShortcut(() => {
        if (!disposed) {
          onTriggerRef.current(true);
        }
      })
        .then((cleanup) => {
          if (disposed) {
            cleanup();
          } else {
            unlisten = cleanup;
          }
        })
        .catch((error) => {
          console.error("Desktop mini-avatar shortcut listener failed", error);
        });
    }

    void setDesktopChatWindowMiniInputShortcut(activeShortcut).catch((error) => {
      console.error("Desktop mini-avatar global shortcut update failed", error);
    });

    return () => {
      disposed = true;
      unlisten?.();
      void setDesktopChatWindowMiniInputShortcut(null).catch((error) => {
        console.error("Desktop mini-avatar global shortcut cleanup failed", error);
      });
    };
  }, [locked, normalizedInputShortcut, shortcutDisabled, standaloneDesktopWindow]);

  return {
    formattedInputShortcut,
    normalizedInputShortcut,
  };
}
