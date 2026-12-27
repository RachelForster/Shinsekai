import type { ReactNode } from "react";

import { Button } from "./Button";
import { MobileTopBarSlot } from "./MobileTopBarSlot";
import "./MobileStepChrome.css";

interface MobileStepProgressProps {
  /** A small button after the count, such as "Skip". */
  action?: ReactNode;
  /** Reads the position out, for example "Step 2 of 3". */
  label: string;
  step: number;
  total: number;
}

/** "2 / 3" at the right of the title bar, and the thin bar under it. */
export function MobileStepProgress({ action, label, step, total }: MobileStepProgressProps) {
  return (
    <>
      <MobileTopBarSlot slot="end">
        <span aria-label={label} className="mobile-step-count">
          {`${step} / ${total}`}
        </span>
        {action}
      </MobileTopBarSlot>
      <div
        aria-label={label}
        aria-valuemax={total}
        aria-valuemin={1}
        aria-valuenow={step}
        className="mobile-step-progress"
        role="progressbar"
      >
        <div className="mobile-step-progress__track">
          <div className="mobile-step-progress__fill" style={{ width: `${(step / total) * 100}%` }} />
        </div>
      </div>
    </>
  );
}

interface MobileStepFooterProps {
  backLabel: string;
  /** The filled button that goes on. */
  children?: ReactNode;
  /** Why the step cannot go on, shown above the buttons. */
  error?: string;
  /** Without it there is no back button. */
  onBack?: () => void;
}

/** The bar fixed at the bottom of a step: "Back" on the left, the main action filling the rest. */
export function MobileStepFooter({ backLabel, children, error, onBack }: MobileStepFooterProps) {
  return (
    <footer className="mobile-step-footer">
      {error ? (
        <p className="mobile-step-footer__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mobile-step-footer__actions">
        {onBack ? (
          <Button className="mobile-step-footer__back" onClick={onBack}>
            {backLabel}
          </Button>
        ) : null}
        {children}
      </div>
    </footer>
  );
}
