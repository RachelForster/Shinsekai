import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";

import { Button } from "./Button";
import "./GuidedFlow.css";

export interface GuidedFlowStep {
  accent?: "accent" | "info" | "success" | "warning";
  badge?: "required" | "optional" | "none";
  content: ReactNode;
  icon?: ReactNode;
  id: string;
  optional?: boolean;
  status?: "pending" | "complete" | "warning";
  title: string;
}

interface GuidedFlowProps {
  activeId?: string;
  backLabel: string;
  beforeNext?: (currentStepId: string) => boolean | Promise<boolean>;
  beforeStepChange?: (currentStepId: string, targetStepId: string) => boolean | Promise<boolean>;
  finishLabel: string;
  headerExtra?: ReactNode;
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
  backLabel,
  beforeNext,
  beforeStepChange,
  finishLabel,
  headerExtra,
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

  useEffect(() => {
    setInternalIndex((index) => clampStep(index, steps.length));
  }, [steps.length]);

  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [activeStep?.id]);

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

  return (
    <section className="guided-flow" aria-label={title}>
      <header className="guided-flow__header">
        <div className="guided-flow__title-row">
          <div>
            <p className="guided-flow__eyebrow">{stepLabel(activeIndex + 1, steps.length)}</p>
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
                <span className="guided-flow__step-icon">{complete ? <Check aria-hidden size={15} /> : step.icon}</span>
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

      <main className="guided-flow__body" data-accent={activeStep.accent ?? "accent"} ref={bodyRef}>
        {activeStep.content}
      </main>

      <footer className="guided-flow__footer">
        <span className="guided-flow__footer-count">{stepLabel(activeIndex + 1, steps.length)}</span>
        <div className="guided-flow__footer-actions">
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
            variant="primary"
          >
            {isLast ? finishLabel : nextLabel}
          </Button>
        </div>
      </footer>
    </section>
  );
}
