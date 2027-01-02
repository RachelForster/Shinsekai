import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";

import { useIsPhoneViewport } from "../hooks/useIsPhoneViewport";
import { Button } from "./Button";
import { MobileStepFooter, MobileStepProgress } from "./MobileStepChrome";
import "./GuidedFlow.css";

export interface GuidedFlowStep {
  accent?: "accent" | "info" | "success" | "warning";
  badge?: "required" | "optional" | "none";
  content: ReactNode;
  icon?: ReactNode;
  id: string;
  optional?: boolean;
  /** The step's content has the main button itself, so on a wide screen the footer's is a quiet one. */
  ownsPrimaryAction?: boolean;
  status?: "pending" | "complete" | "warning";
  title: string;
}

interface GuidedFlowProps {
  activeId?: string;
  /** Something opened from the active step, shown in its place until it is closed. Only on a wide screen. */
  aside?: {
    closeLabel: string;
    content: ReactNode;
    onClose: () => void;
  };
  backLabel: string;
  beforeNext?: (currentStepId: string) => boolean | Promise<boolean>;
  beforeStepChange?: (currentStepId: string, targetStepId: string) => boolean | Promise<boolean>;
  finishLabel: string;
  headerExtra?: ReactNode;
  /** What the phone layout shows in place of `headerExtra`. */
  mobile?: {
    /** A small button in the title bar. */
    action?: ReactNode;
    /** For a step that was opened on its own, not from the one before it. */
    hideBack?: boolean;
    /** Shown above the step's content. */
    lead?: ReactNode;
  };
  nextLabel: string;
  onActiveChange?: (id: string) => void;
  onFinish?: () => void;
  optionalLabel: string;
  requiredLabel: string;
  steps: GuidedFlowStep[];
  stepLabel: (current: number, total: number) => string;
  title: string;
}

function clampStep(index: number, total: number) {
  return Math.max(0, Math.min(index, Math.max(total - 1, 0)));
}

function resolveStepBadge(step: GuidedFlowStep): "required" | "optional" | "none" {
  if (step.badge) {
    return step.badge;
  }
  return step.optional ? "optional" : "required";
}

function isPromiseLike<T>(value: T | Promise<T>): value is Promise<T> {
  return typeof value === "object" && value !== null && "then" in value && typeof value.then === "function";
}

export function GuidedFlow({
  activeId,
  aside: requestedAside,
  backLabel,
  beforeNext,
  beforeStepChange,
  finishLabel,
  headerExtra,
  mobile,
  nextLabel,
  onActiveChange,
  onFinish,
  optionalLabel,
  requiredLabel,
  steps,
  stepLabel,
  title,
}: GuidedFlowProps) {
  const activeIdIndex = activeId ? steps.findIndex((step) => step.id === activeId) : -1;
  const [internalIndex, setInternalIndex] = useState(() =>
    clampStep(activeIdIndex >= 0 ? activeIdIndex : 0, steps.length),
  );
  const activeIndex = clampStep(activeIdIndex >= 0 ? activeIdIndex : internalIndex, steps.length);
  const activeStep = steps[activeIndex];
  const isFirst = activeIndex === 0;
  const isLast = activeIndex === steps.length - 1;
  const bodyRef = useRef<HTMLElement | null>(null);
  const isPhone = useIsPhoneViewport();
  const aside = isPhone ? undefined : requestedAside;
  const asideOpen = Boolean(aside);

  useEffect(() => {
    setInternalIndex((index) => clampStep(index, steps.length));
  }, [steps.length]);

  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [activeStep?.id, asideOpen]);

  const setActiveIndex = (index: number) => {
    const nextIndex = clampStep(index, steps.length);
    setInternalIndex(nextIndex);
    const nextStep = steps[nextIndex];
    if (nextStep) {
      onActiveChange?.(nextStep.id);
    }
  };

  const navigateToIndex = (index: number) => {
    if (!activeStep) {
      return;
    }
    const nextIndex = clampStep(index, steps.length);
    if (nextIndex === activeIndex) {
      aside?.onClose();
      return;
    }
    const nextStep = steps[nextIndex];
    if (!nextStep) {
      return;
    }
    if (beforeStepChange) {
      const result = beforeStepChange(activeStep.id, nextStep.id);
      if (isPromiseLike(result)) {
        void result.then((allowed) => {
          if (allowed) {
            setActiveIndex(nextIndex);
          }
        });
        return;
      }
      if (!result) {
        return;
      }
    }
    setActiveIndex(nextIndex);
  };

  const handleNext = () => {
    if (!activeStep) {
      return;
    }
    if (isLast) {
      onFinish?.();
      return;
    }
    const advance = () => {
      if (beforeNext) {
        const nextResult = beforeNext(activeStep.id);
        if (isPromiseLike(nextResult)) {
          void nextResult.then((allowed) => {
            if (allowed) {
              setActiveIndex(activeIndex + 1);
            }
          });
          return;
        }
        if (!nextResult) {
          return;
        }
      }
      setActiveIndex(activeIndex + 1);
    };
    const nextStep = steps[clampStep(activeIndex + 1, steps.length)];
    if (beforeStepChange && nextStep) {
      const stepResult = beforeStepChange(activeStep.id, nextStep.id);
      if (isPromiseLike(stepResult)) {
        void stepResult.then((allowed) => {
          if (allowed) {
            advance();
          }
        });
        return;
      }
      if (!stepResult) {
        return;
      }
    }
    advance();
  };

  if (!activeStep) {
    return null;
  }

  const activeBadge = resolveStepBadge(activeStep);

  const position = stepLabel(activeIndex + 1, steps.length);

  // The body keeps its place in both layouts: turning the phone must not clear what was typed in a step.
  return (
    <section aria-label={title} className={isPhone ? "guided-flow-mobile" : "guided-flow"}>
      {isPhone ? (
        <>
          <MobileStepProgress action={mobile?.action} label={position} step={activeIndex + 1} total={steps.length} />
          {mobile?.lead}
        </>
      ) : (
        <header className="guided-flow__header">
          <div className="guided-flow__title-row">
            <div>
              <p className="guided-flow__eyebrow">{position}</p>
              <h1 className="guided-flow__title">{title}</h1>
            </div>
            {headerExtra || activeBadge !== "none" ? (
              <div className="guided-flow__header-controls">
                {headerExtra}
                {activeBadge !== "none" ? (
                  <span
                    className="guided-flow__active-requirement"
                    data-optional={activeBadge === "optional" ? "true" : undefined}
                  >
                    {activeBadge === "optional" ? optionalLabel : requiredLabel}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
          <nav className="guided-flow__steps" aria-label={title}>
            {steps.map((step, index) => {
              const selected = index === activeIndex;
              const complete = step.status !== undefined ? step.status === "complete" : index < activeIndex;
              const stepBadge = resolveStepBadge(step);
              return (
                <button
                  aria-current={selected ? "step" : undefined}
                  className="guided-flow__step"
                  data-accent={step.accent ?? "accent"}
                  data-complete={complete ? "true" : undefined}
                  data-selected={selected ? "true" : undefined}
                  data-status={step.status}
                  key={step.id}
                  onClick={() => navigateToIndex(index)}
                  type="button"
                >
                  <span className="guided-flow__step-icon">
                    {complete ? <Check aria-hidden size={15} /> : step.icon}
                  </span>
                  <span className="guided-flow__step-copy">
                    <span className="guided-flow__step-title-row">
                      <span className="guided-flow__step-title">{step.title}</span>
                      {stepBadge !== "none" ? (
                        <span
                          className="guided-flow__step-requirement"
                          data-optional={stepBadge === "optional" ? "true" : undefined}
                        >
                          {stepBadge === "optional" ? optionalLabel : requiredLabel}
                        </span>
                      ) : null}
                    </span>
                  </span>
                </button>
              );
            })}
          </nav>
        </header>
      )}

      <main
        className={isPhone ? "guided-flow-mobile__body" : "guided-flow__body"}
        data-accent={activeStep.accent ?? "accent"}
        ref={bodyRef}
      >
        {aside ? aside.content : activeStep.content}
      </main>

      {isPhone ? (
        <MobileStepFooter
          backLabel={backLabel}
          onBack={isFirst || mobile?.hideBack ? undefined : () => navigateToIndex(activeIndex - 1)}
        >
          <Button onClick={handleNext} variant="primary">
            {isLast ? finishLabel : nextLabel}
          </Button>
        </MobileStepFooter>
      ) : (
        <footer className="guided-flow__footer">
          <span className="guided-flow__footer-count">{position}</span>
          <div className="guided-flow__footer-actions">
            {aside ? (
              <Button icon={<ArrowLeft aria-hidden size={16} />} onClick={aside.onClose} variant="primary">
                {aside.closeLabel}
              </Button>
            ) : (
              <>
                <Button
                  disabled={isFirst}
                  icon={<ArrowLeft aria-hidden size={16} />}
                  onClick={() => navigateToIndex(activeIndex - 1)}
                >
                  {backLabel}
                </Button>
                <Button
                  icon={isLast ? <Check aria-hidden size={16} /> : <ArrowRight aria-hidden size={16} />}
                  onClick={handleNext}
                  variant={activeStep.ownsPrimaryAction ? "ghost" : "primary"}
                >
                  {isLast ? finishLabel : nextLabel}
                </Button>
              </>
            )}
          </div>
        </footer>
      )}
    </section>
  );
}
