import { useI18n } from "../../../shared/i18n";
import type { OnboardingStepId } from "../onboardingUtils";
import { MobileCompletionSummary } from "./MobileCompletionSummary";

interface CompletionSetupPanelProps {
  aiCharacterNames: string[];
  backgroundCount: number;
  installedPluginCount: number;
  llmSummary: string;
  onJumpToStep: (step: OnboardingStepId) => void;
}

type ChecklistStatus = "done" | "pending" | "optional";

export interface ChecklistItem {
  detail: string;
  id: OnboardingStepId;
  status: ChecklistStatus;
  statusLabel: string;
  title: string;
}

/** The last step on the phone. The wide screen ends with `FirstChatPanel`. */
export function CompletionSetupPanel({
  aiCharacterNames,
  backgroundCount,
  installedPluginCount,
  llmSummary,
  onJumpToStep,
}: CompletionSetupPanelProps) {
  const { t } = useI18n();

  const apiReady = Boolean(llmSummary);
  const charactersReady = aiCharacterNames.length > 0;

  const items: ChecklistItem[] = [
    {
      detail: apiReady ? llmSummary : t("onboarding.complete.checklistApiEmpty"),
      id: "api",
      status: apiReady ? "done" : "pending",
      statusLabel: apiReady ? t("onboarding.common.done") : t("onboarding.common.pendingStatus"),
      title: t("onboarding.mobile.api.title"),
    },
    {
      detail:
        installedPluginCount > 0
          ? t("onboarding.complete.checklistPluginsCount", { count: installedPluginCount })
          : t("onboarding.mobile.complete.pluginsNone"),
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
      title: t("onboarding.mobile.characters.title"),
    },
    {
      detail:
        backgroundCount > 0
          ? t("onboarding.complete.checklistBackgroundsCount", { count: backgroundCount })
          : t("onboarding.mobile.complete.backgroundsNone"),
      id: "backgrounds",
      status: backgroundCount > 0 ? "done" : "optional",
      statusLabel: backgroundCount > 0 ? t("onboarding.common.done") : t("onboarding.common.optionalStatus"),
      title: t("onboarding.mobile.backgrounds.title"),
    },
  ];

  return <MobileCompletionSummary items={items} onOpen={onJumpToStep} />;
}
