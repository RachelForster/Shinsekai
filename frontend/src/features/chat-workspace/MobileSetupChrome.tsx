import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

import { useI18n } from "../../shared/i18n";
import { MobileStepFooter, MobileStepProgress } from "../../shared/ui";
import "./MobileSetupChrome.css";

/** How far along the setup is. */
export function MobileSetupProgress({ step, total }: { step: number; total: number }) {
  const { t } = useI18n();
  return (
    <MobileStepProgress label={t("conversation.mobile.stepOf", { current: step, total })} step={step} total={total} />
  );
}

interface MobileSetupFooterProps {
  /** The filled button (or whatever starts the chat). */
  children?: ReactNode;
  /** Why the step cannot go on, shown above the buttons. */
  error?: string;
  onBack?: () => void;
}

/** The setup's bottom bar: "Back", and the button that goes on. */
export function MobileSetupFooter(props: MobileSetupFooterProps) {
  const { t } = useI18n();
  return <MobileStepFooter backLabel={t("conversation.mobile.back")} {...props} />;
}

/** A small grey heading over a group of settings. */
export function MobileSetupHeading({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h3 className="chat-setup-heading" id={id}>
      {children}
    </h3>
  );
}

/** A white card; rows inside it are separated by hairlines. */
export function MobileSetupCard({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={["chat-setup-card", className].filter(Boolean).join(" ")}>{children}</div>;
}

interface MobileSetupRowProps {
  accent?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  label: string;
  onClick: () => void;
  /** What is chosen now, shown in grey before the arrow. */
  value?: string;
}

/** A 56 px row that opens something: a label, the current value, an arrow. */
export function MobileSetupRow({ accent = false, disabled, icon, label, onClick, value }: MobileSetupRowProps) {
  return (
    <button
      className={["chat-setup-row", accent ? "chat-setup-row--accent" : ""].filter(Boolean).join(" ")}
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      {icon ? (
        <span aria-hidden className="chat-setup-row__icon">
          {icon}
        </span>
      ) : null}
      <span className="chat-setup-row__label">{label}</span>
      {value ? <span className="chat-setup-row__value">{value}</span> : null}
      {accent ? null : <ChevronRight aria-hidden className="chat-setup-row__chevron" />}
    </button>
  );
}

/** One line of the summary before starting: what it is on the left, the choice on the right. */
export function MobileSetupFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="chat-setup-fact">
      <span className="chat-setup-fact__label">{label}</span>
      <strong className="chat-setup-fact__value">{value}</strong>
    </div>
  );
}

interface MobileSetupChoiceProps {
  checked: boolean;
  description?: string;
  /** Something after the radio mark, such as a row's own menu button. */
  end?: ReactNode;
  label: string;
  onSelect: () => void;
}

/** A tall option with a radio mark at the right; one of a `role="radiogroup"`. */
export function MobileSetupChoice({ checked, description, end, label, onSelect }: MobileSetupChoiceProps) {
  return (
    <div className={["chat-setup-choice", checked ? "is-checked" : ""].filter(Boolean).join(" ")}>
      <button aria-checked={checked} className="chat-setup-choice__main" onClick={onSelect} role="radio" type="button">
        <span className="chat-setup-choice__text">
          <strong className="chat-setup-choice__label">{label}</strong>
          {description ? <span className="chat-setup-choice__description">{description}</span> : null}
        </span>
        <span aria-hidden className="chat-setup-choice__mark" />
      </button>
      {end}
    </div>
  );
}
