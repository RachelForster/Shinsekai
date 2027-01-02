import { BrandMark } from "./BrandMark";
import { subscriptionName, type Subscription, type SubscriptionTranslate } from "./contracts";
import { limitLevel, limitName, moneyText, resetText, spentShare, tightestLimit, usedText } from "./limitText";
import "./SubscriptionList.css";

interface SubscriptionSummaryProps {
  items: readonly Subscription[];
  locale: string;
  t: SubscriptionTranslate;
}

/** One small field per program that has something to count: the quota that runs out first, or the money left. */
export function SubscriptionSummary({ items, locale, t }: SubscriptionSummaryProps) {
  const now = Date.now();
  const fields = items.flatMap((item) => {
    const limit = tightestLimit(item.limits);
    const balance = item.balances[0];
    const about = [subscriptionName(item.kind), item.plan];
    if (limit) {
      about.push(limitName(limit, t), resetText(limit, now, t, locale));
      return { about, item, level: limitLevel(limit.used), used: limit.used, value: usedText(limit, t, locale) };
    }
    if (!balance) return [];
    about.push(t("subscription.balance"));
    const value = moneyText(balance.amount, balance.currency, locale);
    return { about, item, level: "normal", used: spentShare(balance) ?? 0, value };
  });
  if (!fields.length) return null;
  return (
    <ul className="subscription-summary">
      {fields.map(({ about, item, level, used, value }) => {
        const label = about.filter(Boolean).join(" · ");
        return (
          <li className="subscription-meter" data-level={level} key={item.kind} title={label}>
            <BrandMark kind={item.kind} />
            <span className="subscription-meter__value">{value}</span>
            <progress aria-label={label} max={100} value={used} />
          </li>
        );
      })}
    </ul>
  );
}
