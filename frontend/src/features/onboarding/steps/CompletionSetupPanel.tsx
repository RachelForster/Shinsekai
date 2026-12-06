import { ArrowUpRight, Sparkles } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import { Button } from "../../../shared/ui";
import { OnboardingPanelLayout } from "../OnboardingPanelLayout";
import type { OnboardingStepId } from "../onboardingUtils";
import "./CompletionSetupPanel.css";

interface CompletionSetupPanelProps {
  aiCharacterNames: string[];
  backgroundCount: number;
  installedPluginCount: number;
  llmSummary: string;
  onJumpToStep: (step: OnboardingStepId) => void;
  onOpenStagePreview?: () => void;
}

type ChecklistStatus = "done" | "pending" | "optional";

interface ChecklistItem {
  detail: string;
  id: OnboardingStepId;
  status: ChecklistStatus;
  statusLabel: string;
  title: string;
}

export function CompletionSetupPanel({
  aiCharacterNames,
  backgroundCount,
  installedPluginCount,
  llmSummary,
  onJumpToStep,
  onOpenStagePreview,
}: CompletionSetupPanelProps) {
  const { t } = useI18n();

  const apiReady = Boolean(llmSummary);
  const charactersReady = aiCharacterNames.length > 0;
  const allRequiredReady = apiReady && charactersReady;

  const items: ChecklistItem[] = [
    {
      detail: apiReady ? llmSummary : t("onboarding.complete.checklistApiEmpty"),
      id: "api",
      status: apiReady ? "done" : "pending",
      statusLabel: apiReady ? t("onboarding.common.done") : t("onboarding.common.pendingStatus"),
      title: t("onboarding.api.title"),
    },
    {
      detail:
        installedPluginCount > 0
          ? t("onboarding.complete.checklistPluginsCount", { count: installedPluginCount })
          : t("onboarding.complete.checklistPluginsNone"),
      id: "plugins",
      status: installedPluginCount > 0 ? "done" : "optional",
      statusLabel: installedPluginCount > 0 ? t("onboarding.common.done") : t("onboarding.common.optionalStatus"),
      title: t("onboarding.plugins.title"),
    },
    {
      detail: charactersReady
        ? t("onboarding.complete.checklistCharactersCount", {
            count: aiCharacterNames.length,
            names: aiCharacterNames.slice(0, 3).join(", "),
          })
        : t("onboarding.complete.checklistCharactersEmpty"),
      id: "characters",
      status: charactersReady ? "done" : "pending",
      statusLabel: charactersReady ? t("onboarding.common.done") : t("onboarding.common.pendingStatus"),
      title: t("onboarding.characters.title"),
    },
    {
      detail:
        backgroundCount > 0
          ? t("onboarding.complete.checklistBackgroundsCount", { count: backgroundCount })
          : t("onboarding.complete.checklistBackgroundsTransparent"),
      id: "backgrounds",
      status: backgroundCount > 0 ? "done" : "optional",
      statusLabel: backgroundCount > 0 ? t("onboarding.common.done") : t("onboarding.common.optionalStatus"),
      title: t("onboarding.backgrounds.title"),
    },
  ];

  return (
    <OnboardingPanelLayout description={t("onboarding.complete.description")} title={t("onboarding.complete.title")}>
      <section className="onboarding-complete-banner" data-incomplete={allRequiredReady ? undefined : "true"}>
        <div className="onboarding-complete-banner__content">
          <span className="onboarding-complete-banner__eyebrow">
            {t(allRequiredReady ? "onboarding.common.done" : "onboarding.complete.incompleteEyebrow")}
          </span>
          <h2>
            {t(allRequiredReady ? "onboarding.complete.bannerTitle" : "onboarding.complete.bannerIncompleteTitle")}
          </h2>
          <p>{t(allRequiredReady ? "onboarding.complete.bannerBody" : "onboarding.complete.bannerIncompleteBody")}</p>
          {onOpenStagePreview ? (
            <div className="onboarding-panel-inline-actions" style={{ marginTop: "var(--space-2)" }}>
              <Button
                className="onboarding-compact-button"
                icon={<Sparkles aria-hidden size={14} />}
                onClick={onOpenStagePreview}
                variant="primary"
              >
                {t("onboarding.actions.previewStage")}
              </Button>
            </div>
          ) : null}
        </div>
        <div className="onboarding-complete-banner__mascot" aria-hidden>
          <img alt="" src="/onboarding-catgirl-complete.png" />
        </div>
      </section>

      <section className="onboarding-checklist" aria-label={t("onboarding.complete.checklistTitle")}>
        <h3 className="onboarding-checklist__heading">{t("onboarding.complete.checklistTitle")}</h3>
        <div className="onboarding-checklist__rows">
          {items.map((item) => (
            <div className="onboarding-checklist__row" data-status={item.status} key={item.id}>
              <div className="onboarding-checklist__info">
                <div className="onboarding-checklist__title-line">
                  <strong>{item.title}</strong>
                  <span className="onboarding-checklist__badge" data-status={item.status}>
                    {item.statusLabel}
                  </span>
                </div>
                <p>{item.detail}</p>
              </div>
              <Button
                className="onboarding-compact-button"
                icon={<ArrowUpRight aria-hidden size={14} />}
                onClick={() => onJumpToStep(item.id)}
                variant="ghost"
              >
                {t(item.status === "done" ? "onboarding.actions.goEdit" : "onboarding.actions.goConfigure")}
              </Button>
            </div>
          ))}
        </div>
      </section>
    </OnboardingPanelLayout>
  );
}
