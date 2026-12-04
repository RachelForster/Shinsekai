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

export function FieldBlock({ children, help, label }: { children: ReactNode; help?: string; label: string }) {
  return (
    <label className="onboarding-field">
      <span className="onboarding-field__label">{label}</span>
      {children}
      {help ? <span className="onboarding-field__help">{help}</span> : null}
    </label>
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
  title,
}: {
  children: ReactNode;
  defaultOpen?: boolean;
  description?: string;
  title: string;
}) {
  return (
    <details className="onboarding-task-panel" open={defaultOpen}>
      <summary className="onboarding-task-panel__summary">
        <span>
          <span className="onboarding-task-panel__title">{title}</span>
          {description ? <span className="onboarding-task-panel__description">{description}</span> : null}
        </span>
        <ChevronDown aria-hidden className="onboarding-task-panel__chevron" size={18} />
      </summary>
      <div className="onboarding-task-panel__body">{children}</div>
    </details>
  );
}
