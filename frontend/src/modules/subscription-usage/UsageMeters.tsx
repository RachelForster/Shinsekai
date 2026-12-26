import type { CSSProperties } from "react";

import type { AccountBalance, Subscription, SubscriptionTranslate, UsageLimit } from "./contracts";
import {
  groupName,
  limitLevel,
  limitName,
  moneyText,
  resetText,
  spentShare,
  usedText,
  type LimitLevel,
} from "./limitText";

interface MeterText {
  locale: string;
  now: number;
  t: SubscriptionTranslate;
}

interface MeterProps {
  name: string;
  value: string;
  detail?: string;
  level?: LimitLevel;
  /** Percent used, 0 to 100. */
  used: number;
  t: SubscriptionTranslate;
}

function Meter({ detail, level = "normal", name, t, used, value }: MeterProps) {
  return (
    <div className="subscription-meter" data-level={level}>
      <span className="subscription-meter__name">{name}</span>
      <span className="subscription-meter__value">{value}</span>
      <progress aria-label={t("subscription.limit.label", { name })} max={100} value={used} />
      {detail ? <span className="subscription-meter__detail">{detail}</span> : null}
    </div>
  );
}

export function LimitMeter({ limit, locale, now, t }: MeterText & { limit: UsageLimit }) {
  return (
    <Meter
      detail={resetText(limit, now, t, locale)}
      level={limitLevel(limit.used)}
      name={limitName(limit, t)}
      t={t}
      used={limit.used}
      value={usedText(limit, t, locale)}
    />
  );
}

/** Prepaid money: what is left, and how much of everything ever paid in is gone. */
function BalanceMeter({ balance, locale, t }: Omit<MeterText, "now"> & { balance: AccountBalance }) {
  const used = spentShare(balance);
  const spent = used === undefined ? "" : moneyText(balance.spent, balance.currency, locale);
  return (
    <Meter
      detail={spent && t("subscription.balance.spent", { amount: spent })}
      name={t("subscription.balance")}
      t={t}
      used={used ?? 0}
      value={moneyText(balance.amount, balance.currency, locale)}
    />
  );
}

/** Three in a row at most, and never one alone in the last row. */
function columnsFor(count: number): number {
  return count === 4 ? 2 : Math.min(count, 3);
}

/** Everything one program told, as meters that share the width evenly. */
export function UsageMeters({ item, ...text }: MeterText & { item: Subscription }) {
  const groups = [...new Set(item.limits.map((limit) => limit.group))];
  const meters = groups.flatMap((group) => {
    const own = item.limits.filter((limit) => limit.group === group);
    // A group of models nobody has used yet needs one meter, not one per window.
    return groups.length > 1 && own.every((limit) => limit.used === 0 && !limit.resetsAt)
      ? [<Meter key={group} name={groupName(group)} t={text.t} used={0} value={text.t("subscription.limit.unused")} />]
      : own.map((limit) => <LimitMeter key={`${group}:${limit.minutes}:${limit.scope}`} limit={limit} {...text} />);
  });
  for (const balance of item.balances) {
    meters.push(<BalanceMeter balance={balance} key={balance.currency} {...text} />);
  }
  return (
    <div
      className="subscription-meters"
      style={{ "--subscription-columns": columnsFor(meters.length) } as CSSProperties}
    >
      {meters}
    </div>
  );
}
