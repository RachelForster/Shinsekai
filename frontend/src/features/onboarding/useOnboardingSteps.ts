import { useEffect, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

import type { OnboardingStepId } from "./onboardingUtils";

const STEP_IDS: readonly OnboardingStepId[] = ["api", "plugins", "characters", "backgrounds", "complete"];
/** The same name as in the chat setup: the shell reads it to open every step at its top. */
const STEP_PARAM = "step";

export interface StepLocationState {
  /** Another page asks for a step this way, such as a plugin's settings when they lead back here. */
  activeStep?: unknown;
  /** Who was picked and what was typed, for a trip to another page and back. */
  firstChat?: { picked: string; sentence: string };
  onboardingFrom?: "next" | "summary";
}

export function isOnboardingStepId(value: unknown): value is OnboardingStepId {
  return STEP_IDS.some((id) => id === value);
}

/**
 * Which step of the guide is shown.
 * On a phone the step is part of the address (`step=2`), so the phone's own back button goes one step back.
 * On a wide screen it stays out of the address and the history.
 */
export function useOnboardingSteps(isPhone: boolean) {
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const state = location.state as StepLocationState | null;
  const requested = isOnboardingStepId(state?.activeStep) ? state.activeStep : undefined;
  const addressed = STEP_IDS[Number(params.get(STEP_PARAM)) - 1] as OnboardingStepId | undefined;
  const [kept, setKept] = useState<OnboardingStepId>(requested ?? addressed ?? "api");

  useEffect(() => {
    if (requested) {
      setKept(requested);
    }
  }, [requested, location.key]); // asked for again, it is another visit with the same step

  // Taken over while rendering, so turning the phone never shows another step in between and loses what was typed.
  const [wasPhone, setWasPhone] = useState(isPhone);
  if (wasPhone !== isPhone) {
    setWasPhone(isPhone);
    if (addressed && !isPhone) {
      setKept(addressed);
    }
  }

  const activeStep = isPhone ? (addressed ?? kept) : kept;
  /** Opened from the list on the last step, to fix one thing and return. */
  const isDetour = isPhone && state?.onboardingFrom === "summary";

  const withStep = (step: OnboardingStepId) => {
    const next = new URLSearchParams(params);
    next.set(STEP_PARAM, String(STEP_IDS.indexOf(step) + 1));
    return next;
  };

  const showOnWideScreen = (step: OnboardingStepId) => {
    setKept(step);
    if (params.has(STEP_PARAM)) {
      const next = new URLSearchParams(params);
      next.delete(STEP_PARAM);
      setParams(next, { replace: true });
    }
  };

  return {
    activeStep,
    isDetour,
    /** Opens a step from the list on the last one. */
    openFromSummary: (step: OnboardingStepId) => {
      if (isPhone) {
        setParams(withStep(step), { state: { onboardingFrom: "summary" } satisfies StepLocationState });
      } else {
        showOnWideScreen(step);
      }
    },
    /** Moves with "Next" and "Back". */
    show: (step: OnboardingStepId) => {
      if (!isPhone) {
        showOnWideScreen(step);
        return;
      }
      const isBack = STEP_IDS.indexOf(step) < STEP_IDS.indexOf(activeStep);
      if (isDetour || (isBack && state?.onboardingFrom === "next")) {
        navigate(-1);
      } else if (isBack) {
        setParams(withStep(step), { replace: true });
      } else {
        setParams(withStep(step), { state: { onboardingFrom: "next" } satisfies StepLocationState });
      }
    },
  };
}
