import { useCallback, useState } from "react";

export const DISMISSED_TASK_CARDS_KEY = "shinsekai-dismissed-task-cards";
/** A finished card shows for 12 hours at most, so only the latest dismissals matter. */
const MAX_REMEMBERED = 50;

function storedDismissals(): string[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(DISMISSED_TASK_CARDS_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/**
 * The finished task cards the user closed. They stay closed when the stage is
 * opened again, so one failed task does not come back with every chat.
 */
export function useDismissedTaskCards(): { dismissed: ReadonlySet<string>; dismiss: (taskId: string) => void } {
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set(storedDismissals()));
  const dismiss = useCallback((taskId: string) => {
    setDismissed((previous) => new Set(previous).add(taskId));
    try {
      const ids = [...storedDismissals().filter((id) => id !== taskId), taskId].slice(-MAX_REMEMBERED);
      window.localStorage.setItem(DISMISSED_TASK_CARDS_KEY, JSON.stringify(ids));
    } catch {
      // Private mode: the card stays closed until the stage is opened again.
    }
  }, []);
  return { dismissed, dismiss };
}
