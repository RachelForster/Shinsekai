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
  /** `whileWorking`: the user does not want to watch, so it stays closed for later tasks too. */
  close: (whileWorking?: boolean) => void;
  /** A task just started: show the window unless the user closed one earlier. */
  show: () => void;
}

/** Whether the window that shows the assistant at work is open on the stage. */
export function useAgentWorkWindow(): AgentWorkWindowState {
  const [isOpen, setOpen] = useState(false);
  const choice = useRef<string | null>(null);
  const remember = useCallback((value: string) => {
    choice.current = value;
    try {
      window.localStorage.setItem(AGENT_WORK_WINDOW_KEY, value);
    } catch {
      // Private mode: the choice lasts until the stage is opened again.
    }
  }, []);
  const open = useCallback(() => {
    setOpen(true);
    remember("open");
  }, [remember]);
  const close = useCallback(
    (whileWorking = false) => {
      setOpen(false);
      if (whileWorking) remember(STAYS_CLOSED);
    },
    [remember],
  );
  const show = useCallback(() => {
    if (choice.current ? choice.current !== STAYS_CLOSED : opensByItself()) setOpen(true);
  }, []);
  return useMemo(() => ({ isOpen, open, close, show }), [isOpen, open, close, show]);
}
