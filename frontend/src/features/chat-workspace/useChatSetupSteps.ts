import { useEffect, useRef } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

export type ChatSetupStep = 1 | 2 | 3;

/** The address parameter that names the step; the shell reads it to open every step at its top. */
export const CHAT_SETUP_STEP_PARAM = "step";

interface StepLocationState {
  chatSetupStep?: boolean;
}

/**
 * The step of the phone's "New chat" flow lives in the address (`step=2`), so each "Next" adds a history entry
 * and the phone's own back button goes one step back instead of leaving the flow.
 */
export function useChatSetupSteps() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const raw = Number(params.get(CHAT_SETUP_STEP_PARAM));
  const step: ChatSetupStep = raw === 2 || raw === 3 ? raw : 1;
  const cameByNext = Boolean((location.state as StepLocationState | null)?.chatSetupStep);

  const withStep = (target: ChatSetupStep, changes: Record<string, string | undefined> = {}) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    next.set("tab", "new");
    if (target === 1) next.delete(CHAT_SETUP_STEP_PARAM);
    else next.set(CHAT_SETUP_STEP_PARAM, String(target));
    return next;
  };

  return {
    step,
    /** Moves forward and leaves the current step in the history. */
    goTo: (target: ChatSetupStep, changes?: Record<string, string | undefined>) =>
      setParams(withStep(target, changes), { state: { chatSetupStep: true } satisfies StepLocationState }),
    /** One step back: through the history when "Next" brought us here, otherwise in place. */
    back: () => {
      if (step === 1) return;
      if (cameByNext) {
        navigate(-1);
        return;
      }
      setParams(withStep((step - 1) as ChatSetupStep), { replace: true });
    },
  };
}

/**
 * Sends the last step back to the one before it when nothing was chosen there. The address keeps the step but not
 * the choice, so a reload, or going back from the chat it started, opens the last step empty.
 */
export function useReturnToChoice(missing: boolean, onBack: () => void) {
  const returned = useRef(false);
  useEffect(() => {
    if (!missing) {
      returned.current = false;
      return;
    }
    // Going back takes a moment to show; asking again meanwhile would go back twice.
    if (returned.current) return;
    returned.current = true;
    onBack();
  }, [missing, onBack]);
}
