import { useEffect, useState, type ReactNode } from "react";

import { AccountButton } from "./AccountButton";
import { BrandMark } from "./BrandMark";
import { subscriptionName, type Subscription, type SubscriptionTranslate } from "./contracts";
import { PlanPlate } from "./PlanPlate";
import { UsageMeters } from "./UsageMeters";
import "./SubscriptionList.css";

export interface SubscriptionListProps {
  items: readonly Subscription[];
  locale: string;
  t: SubscriptionTranslate;
  onRefresh?: (kind: string) => void;
  onSignIn?: (kind: string) => void;
  onSignOut?: (kind: string) => void;
  /** What else a program needs, such as a button to install it. */
  renderActions?: (item: Subscription) => ReactNode;
}

/** The current time, kept true for "today 15:30" and passed resets while the list stays open. */
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function noteOf(item: Subscription, t: SubscriptionTranslate): string {
  if (!item.installed) return "";
  if (item.accountProblem && !item.signingIn) {
    return t(item.accountProblem === "signIn" ? "subscription.signIn.failed" : "subscription.signOut.failed");
  }
  if (item.login === "no") return t(item.signingIn ? "subscription.note.signingIn" : "subscription.note.signIn");
  if (item.login === "api") return t("subscription.note.apiKey");
  if (item.problem === "timeout") return t("subscription.note.timeout");
  return item.problem ? t("subscription.note.failed") : "";
}

function RefreshButton({
  item,
  onRefresh,
  t,
}: { item: Subscription } & Pick<SubscriptionListProps, "onRefresh" | "t">) {
  if (!onRefresh) return null;
  return (
    <button
      aria-label={`${t("subscription.refresh")} ${subscriptionName(item.kind)}`}
      className="subscription-refresh"
      data-busy={item.checking ? "true" : undefined}
      disabled={item.checking}
      onClick={() => onRefresh(item.kind)}
      title={t("subscription.refresh")}
      type="button"
    >
      <svg
        aria-hidden
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        viewBox="0 0 24 24"
      >
        <path d="M20 4v6h-6M4 20v-6h6M20 10a8 8 0 0 0-15-2M4 14a8 8 0 0 0 15 2" />
      </svg>
    </button>
  );
}

/** Plans and what is left of them, one line per program, and nothing else: it draws what it is given. */
export function SubscriptionList(props: SubscriptionListProps) {
  const { items, locale, onRefresh, onSignIn, onSignOut, renderActions, t } = props;
  const now = useNow();
  return (
    <div className="subscription-list">
      {items.map((item) => {
        const told = item.limits.length > 0 || item.balances.length > 0;
        const credits =
          item.credits === "unlimited"
            ? t("subscription.credits.unlimited")
            : item.credits && t("subscription.credits", { amount: item.credits });
        const note = [item.checkedAt ? noteOf(item, t) : "", credits].filter(Boolean).join(" · ");
        return (
          <section
            aria-label={subscriptionName(item.kind)}
            className="subscription-row"
            data-busy={item.checking ? "true" : undefined}
            key={item.kind}
          >
            <BrandMark kind={item.kind} />
            <div className="subscription-title">
              <h3 title={item.version ? `v${item.version}` : undefined}>{subscriptionName(item.kind)}</h3>
              <PlanPlate item={item} t={t} />
            </div>
            <div className="subscription-body">
              {item.checkedAt ? null : <div aria-hidden className="subscription-blank" />}
              {told ? <UsageMeters item={item} locale={locale} now={now} t={t} /> : null}
              {note ? <p className="subscription-note">{note}</p> : null}
            </div>
            <div className="subscription-actions">
              {renderActions?.(item)}
              <AccountButton item={item} onSignIn={onSignIn} onSignOut={onSignOut} t={t} />
              <RefreshButton item={item} onRefresh={onRefresh} t={t} />
            </div>
          </section>
        );
      })}
    </div>
  );
}
