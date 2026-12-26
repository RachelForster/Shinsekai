import { useSubscriptions } from "../../../entities/agent/useSubscriptions";
import { SubscriptionSummary } from "../../../modules/subscription-usage";
import { useI18n } from "../../../shared/i18n";
import { isDesktopOnlyFeaturesHidden } from "../../../shared/platform/runtimeTarget";

/** What is left of the assistants' plans, while their work window is open. */
export function AssistantQuotas() {
  const { language, t } = useI18n();
  const { items } = useSubscriptions({ enabled: !isDesktopOnlyFeaturesHidden() });
  return <SubscriptionSummary items={items} locale={language.replace("_", "-")} t={t} />;
}
