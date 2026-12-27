import { CheckCircle2, ChevronRight, Circle } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import { Mascot } from "../../../shared/ui";
import type { OnboardingStepId } from "../onboardingUtils";
import type { ChecklistItem } from "./CompletionSetupPanel";
import "./MobileCompletionSummary.css";

interface MobileCompletionSummaryProps {
  items: readonly ChecklistItem[];
  onOpen: (step: OnboardingStepId) => void;
}

/** The last step on the phone: what is ready and what is not. Each row opens its step. */
export function MobileCompletionSummary({ items, onOpen }: MobileCompletionSummaryProps) {
  const { t } = useI18n();
  const pendingCount = items.filter((item) => item.status === "pending").length;

  return (
    <div className="onboarding-summary">
      <section className="onboarding-summary__banner">
        <div className="onboarding-summary__banner-text">
          <h2>
            {pendingCount
              ? t("onboarding.mobile.complete.pendingTitle", { count: pendingCount })
              : t("onboarding.mobile.complete.readyTitle")}
          </h2>
          <p>{t(pendingCount ? "onboarding.mobile.complete.pendingBody" : "onboarding.mobile.complete.readyBody")}</p>
        </div>
        <Mascot mood="celebrating" />
      </section>

      <ul aria-label={t("onboarding.complete.checklistTitle")} className="onboarding-summary__list">
        {items.map((item) => (
          <li key={item.id}>
            <button
              className="onboarding-summary__row"
              data-status={item.status}
              onClick={() => onOpen(item.id)}
              type="button"
            >
              {item.status === "done" ? <CheckCircle2 aria-hidden /> : <Circle aria-hidden />}
              <span className="onboarding-summary__text">
                <strong>{item.title}</strong>
                <span>{item.detail}</span>
              </span>
              <span className={item.status === "done" ? "visually-hidden" : "onboarding-summary__status"}>
                {item.statusLabel}
              </span>
              <ChevronRight aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
