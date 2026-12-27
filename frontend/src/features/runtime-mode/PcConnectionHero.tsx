import { Check, Laptop, ShieldAlert, Smartphone, X } from "lucide-react";
import type { ReactNode } from "react";

import type { PcConnectionTone } from "./pcConnectionView";
import "./PcConnectionHero.css";

export interface PcConnectionHeroAction {
  disabled?: boolean;
  icon?: ReactNode;
  kind: "plain" | "primary" | "tonal";
  label: string;
  onClick: () => void;
}

interface PcConnectionHeroProps {
  actions: readonly PcConnectionHeroAction[];
  /** Shown between the words and the buttons, such as the steps to pair for the first time. */
  children?: ReactNode;
  error?: string | null;
  /** Quieter lines under the status, such as when the next try starts. */
  notes?: readonly (string | null)[];
  status: string;
  title: string;
  tone: PcConnectionTone;
}

function LinkMark({ tone }: { tone: PcConnectionTone }) {
  const Icon = tone === "ok" ? Check : tone === "warn" ? X : tone === "danger" ? ShieldAlert : null;
  return Icon ? (
    <span className="pc-connect-hero__mark">
      <Icon />
    </span>
  ) : null;
}

/** The phone, the computer and what is between them, with one line of words and one main button. */
export function PcConnectionHero({ actions, children, error, notes = [], status, title, tone }: PcConnectionHeroProps) {
  return (
    <section className="pc-connect-hero" data-tone={tone}>
      <div aria-hidden className="pc-connect-hero__scene">
        <span className="pc-connect-hero__device">
          <Smartphone />
        </span>
        <span className="pc-connect-hero__link">
          <i />
          <i />
          <i />
          <i />
          <i />
          <LinkMark tone={tone} />
        </span>
        <span className="pc-connect-hero__device pc-connect-hero__device--pc">
          <Laptop />
        </span>
      </div>
      <h3 className="pc-connect-hero__title">{title}</h3>
      <p aria-live="polite" className="pc-connect-hero__status">
        {status}
      </p>
      {notes.map((note) =>
        note ? (
          <p className="pc-connect-hero__note" key={note}>
            {note}
          </p>
        ) : null,
      )}
      {error ? (
        <p className="pc-connect-hero__error" role="alert">
          {error}
        </p>
      ) : null}
      {children}
      {actions.length ? (
        <div className="pc-connect-hero__actions">
          {actions.map((action) => (
            <button
              className="pc-connect-hero__action"
              data-kind={action.kind}
              disabled={action.disabled}
              key={action.label}
              onClick={action.onClick}
              type="button"
            >
              {action.icon}
              <span>{action.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
