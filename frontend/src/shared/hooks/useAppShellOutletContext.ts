import { useOutletContext } from "react-router-dom";

/** What the shell hands to the page it is showing. */
export interface AppShellOutletContext {
  /** Opens the assistant drawer, which the phone has no sidebar button for. */
  openAssistant: () => void;
}

/** The shell's context, or null for a page rendered outside the shell (as in a test). */
export function useAppShellOutletContext(): AppShellOutletContext | null {
  return useOutletContext<AppShellOutletContext | null>() ?? null;
}
