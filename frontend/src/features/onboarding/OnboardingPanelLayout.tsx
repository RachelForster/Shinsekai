import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";

import { useI18n } from "../../shared/i18n";

interface OnboardingPanelLayoutProps {
  actions?: ReactNode;
  children: ReactNode;
  description: string;
  done?: boolean;
  title: string;
}

export function OnboardingPanelLayout({ actions, children, description, done, title }: OnboardingPanelLayoutProps) {
  const { t } = useI18n();

  return (
    <div className="onboarding-panel-layout">
      <div className="onboarding-panel-layout__intro">
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
        {done ? <span className="onboarding-status-chip">{t("onboarding.common.done")}</span> : null}
      </div>
      <div className="onboarding-panel-layout__content">{children}</div>
      {actions ? <div className="onboarding-panel-layout__actions">{actions}</div> : null}
    </div>
  );
}

export function FieldBlock({
  children,
  help,
  helpTone = "info",
  label,
}: {
  children: ReactNode;
  help?: string;
  helpTone?: "info" | "muted" | "error";
  label: string;
}) {
  const helpClassName =
    helpTone === "error"
      ? "onboarding-field__error-help"
      : helpTone === "muted"
        ? "onboarding-field__muted-help"
        : "onboarding-field__help";
  return (
    <div className="onboarding-field">
      <label className="onboarding-field__control">
        <span className="onboarding-field__label">{label}</span>
        {children}
      </label>
      {help ? <span className={helpClassName}>{help}</span> : null}
    </div>
  );
}

export function ExistingList({ emptyLabel, items }: { emptyLabel: string; items: string[] }) {
  const { t } = useI18n();
  if (!items.length) {
    return <p className="onboarding-list-empty">{emptyLabel}</p>;
  }
  const visible = items.slice(0, 8);
  const remaining = items.length - visible.length;
  return (
    <div className="onboarding-pill-list">
      {visible.map((item) => (
        <span className="onboarding-pill" key={item}>
          {item}
        </span>
      ))}
      {remaining > 0 ? (
        <span className="onboarding-pill onboarding-pill--muted">
          {t("onboarding.common.moreCount", { count: remaining })}
        </span>
      ) : null}
    </div>
  );
}

export function OnboardingTaskPanel({
  children,
  defaultOpen = false,
  description,
  statusBadge,
  title,
}: {
  children: ReactNode;
  defaultOpen?: boolean;
  description?: string;
  statusBadge?: string;
  title: string;
}) {
  return (
    <details className="onboarding-task-panel" open={defaultOpen}>
      <summary className="onboarding-task-panel__summary">
        <span>
          <span className="onboarding-task-panel__title">{title}</span>
          {description ? <span className="onboarding-task-panel__description">{description}</span> : null}
        </span>
        <span className="onboarding-task-panel__summary-end">
          {statusBadge ? <span className="onboarding-status-chip">{statusBadge}</span> : null}
          <ChevronDown aria-hidden className="onboarding-task-panel__chevron" size={18} />
        </span>
      </summary>
      <div className="onboarding-task-panel__body">{children}</div>
    </details>
  );
}
