import { useCallback, useMemo, useRef, useState } from "react";

export const AGENT_WORK_WINDOW_KEY = "shinsekai-agent-work-window";
const STAYS_CLOSED = "closed";

function opensByItself(): boolean {
  try {
    return window.localStorage.getItem(AGENT_WORK_WINDOW_KEY) !== STAYS_CLOSED;
  } catch {
    return true;
  }
}

export interface AgentWorkWindowState {
  isOpen: boolean;
  /** The user opens it; from now on it opens by itself again. */
  open: () => void;
  /** A manual close suppresses automatic opening until the user explicitly reopens it. */
  close: () => void;
  /** A task just started: show the window unless the user closed one earlier. */
  show: () => void;
}

/** Whether the window that shows the assistant at work is open on the stage. */
export function useAgentWorkWindow(): AgentWorkWindowState {
  const [isOpen, setOpen] = useState(false);
  const unsavedChoice = useRef<string | null>(null);
  const remember = useCallback((value: string) => {
    try {
      window.localStorage.setItem(AGENT_WORK_WINDOW_KEY, value);
      unsavedChoice.current = null;
    } catch {
      unsavedChoice.current = value;
    }
  }, []);
  const open = useCallback(() => {
    setOpen(true);
    remember("open");
  }, [remember]);
  const close = useCallback(() => {
    setOpen(false);
    remember(STAYS_CLOSED);
  }, [remember]);
  const show = useCallback(() => {
    // Another stage can change the preference between two tasks.
    if (unsavedChoice.current ? unsavedChoice.current !== STAYS_CLOSED : opensByItself()) setOpen(true);
  }, []);
  return useMemo(() => ({ isOpen, open, close, show }), [isOpen, open, close, show]);
}
