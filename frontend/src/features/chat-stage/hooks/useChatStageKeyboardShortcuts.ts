import { useEffect } from "react";

export function useChatStageKeyboardShortcuts({
  disabled,
  onAdvance,
  onExitCg,
  onToggleAuto,
}: {
  disabled: boolean;
  onAdvance: () => void;
  onExitCg?: () => void;
  onToggleAuto: () => void;
}) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (
        target?.isContentEditable ||
        // Keys pressed inside a floating panel (history, UI settings) belong to that panel.
        target?.closest("a, button, input, textarea, select, summary, [role='button'], [role='link'], [role='dialog']")
      ) {
        return;
      }
      if (disabled) {
        return;
      }
      if (event.key === "Escape" && onExitCg) {
        event.preventDefault();
        onExitCg();
      } else if (event.key === " " || event.key === "Enter") {
        event.preventDefault();
        onAdvance();
      } else if (event.key === "a" || event.key === "A") {
        onToggleAuto();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [disabled, onAdvance, onExitCg, onToggleAuto]);
}
