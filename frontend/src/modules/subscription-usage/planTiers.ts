export type PlanEmblemName =
  | "bag"
  | "bagPlus"
  | "bolt"
  | "brilliant"
  | "cap"
  | "coins"
  | "crowd"
  | "crown"
  | "duo"
  | "flag"
  | "flask"
  | "gem"
  | "gemPlus"
  | "key"
  | "lock"
  | "peaks"
  | "plane"
  | "plus"
  | "rays"
  | "spark"
  | "sprout"
  | "star"
  | "tower";

/** Colour means price and nothing else; the emblem tells the plans apart. */
export type PlanTier = "free" | "low" | "mid" | "high" | "top";

/**
 * `"<program> <plan>"` → emblem, and the monthly fee in yen (dollar prices at 158) or the tier itself where no fee
 * is published. The first match wins, so the narrower names come first.
 */
const PLANS: readonly [RegExp, PlanEmblemName, number | PlanTier][] = [
  [/pay.?as|usage.?based/i, "coins", "low"],
  [/academic|research/i, "flask", "low"],
  [/\bedu/i, "cap", "low"],
  [/enterprise/i, "tower", "high"],
  [/ultra.*\b5x/i, "crown", 15800],
  [/ultra/i, "crown", 31600],
  [/business.*premium/i, "bagPlus", 19750],
  [/business/i, "bag", 3950],
  [/team.*(premium|super)/i, "crowd", 15800],
  [/team/i, "duo", 3950],
  [/\bmax\b/i, "peaks", 15800],
  [/super/i, "bolt", 15800],
  [/premium/i, "star", 4740],
  [/pro.*500/i, "rays", 79000],
  [/pro.*200/i, "brilliant", 30000],
  [/pro.*100/i, "gem", 16800],
  [/pro ?(\+|plus)/i, "gemPlus", 9480],
  [/antigravity.*\bpro\b/i, "spark", 2900],
  [/\bpro\b/i, "gem", 3160],
  [/codex plus/i, "plus", 3000],
  [/plus/i, "plus", 1200],
  [/\bgo\b/i, "plane", 1500],
  [/start/i, "flag", 1100],
  [/free|hobby/i, "sprout", 0],
];

function tierOf(fee: number): PlanTier {
  if (fee >= 30000) return "top";
  if (fee >= 10000) return "high";
  if (fee >= 2900) return "mid";
  return fee > 0 ? "low" : "free";
}

export function planLook(kind: string, plan: string): { emblem?: PlanEmblemName; tier: PlanTier } {
  const found = PLANS.find(([pattern]) => pattern.test(`${kind} ${plan}`));
  if (!found) return { tier: "free" };
  const [, emblem, price] = found;
  return { emblem, tier: typeof price === "number" ? tierOf(price) : price };
}
