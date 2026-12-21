import type { Subscription, SubscriptionTranslate } from "./contracts";
import { PLAN_EMBLEMS } from "./planEmblems";
import { planLook, type PlanEmblemName, type PlanTier } from "./planTiers";

interface Plate {
  emblem?: PlanEmblemName;
  look?: PlanTier | "signed-out";
  text: string;
}

function plateOf(item: Subscription, t: SubscriptionTranslate): Plate {
  if (!item.checkedAt) return { text: t("subscription.state.checking") };
  if (!item.installed) return { text: t("subscription.state.missing") };
  if (item.login === "no") return { emblem: "lock", look: "signed-out", text: t("subscription.state.signedOut") };
  if (item.login === "api") return { emblem: "key", text: t("subscription.state.apiKey") };
  if (item.login === "unknown") return { text: t("subscription.state.unknown") };
  if (!item.plan) return { text: t("subscription.state.signedIn") };
  const { emblem, tier } = planLook(item.kind, item.plan);
  return { emblem, look: tier, text: item.plan };
}

/** The plan as a small plate: one shape for all, one colour per price tier. */
export function PlanPlate({ item, t }: { item: Subscription; t: SubscriptionTranslate }) {
  const { emblem, look = "free", text } = plateOf(item, t);
  return (
    <span className="subscription-plate" data-look={look} title={text}>
      {emblem ? (
        <svg
          aria-hidden
          dangerouslySetInnerHTML={{ __html: PLAN_EMBLEMS[emblem] }}
          fill="currentColor"
          viewBox="0 0 24 24"
        />
      ) : null}
      <span>{text}</span>
    </span>
  );
}
