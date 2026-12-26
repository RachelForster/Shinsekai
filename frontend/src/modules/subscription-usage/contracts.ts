/** One quota window of a plan. */
export interface UsageLimit {
  /** Models that share the quota, as the program names them; empty when there is only one group. */
  group: string;
  minutes: number;
  /** Percent used, 0 to 100. */
  used: number;
  /** Unix seconds. */
  resetsAt: number | null;
  /** `"all"` or a model's name when a plan has several windows of one length. */
  scope: string;
}

/** Prepaid money left on the account. */
export interface AccountBalance {
  currency: string;
  /** A decimal number, as `spent`. */
  amount: string;
  /** All money spent so far; empty when the program does not tell. */
  spent: string;
}

/** What `core.agent.subscriptions` reports about one program. */
export interface Subscription {
  kind: string;
  installed: boolean;
  /** `api`: signed in with an API key, so there is no plan. */
  login: "yes" | "no" | "api" | "unknown";
  plan: string;
  limits: UsageLimit[];
  balances: AccountBalance[];
  credits: string;
  version: string;
  problem: "" | "timeout" | "failed";
  /** Unix seconds; 0 before the first check. */
  checkedAt: number;
  /** A check is running. */
  checking?: boolean;
  /** The program's own sign-in window is open. */
  signingIn?: boolean;
  /** What the user last asked for and did not get. */
  accountProblem?: "" | "signIn" | "signOut";
}

export type SubscriptionTranslate = (key: SubscriptionMessageKey, values?: Record<string, string | number>) => string;

export type SubscriptionMessageKey =
  | "subscription.state.checking"
  | "subscription.state.unknown"
  | "subscription.state.missing"
  | "subscription.state.signedOut"
  | "subscription.state.signedIn"
  | "subscription.state.apiKey"
  | "subscription.note.signIn"
  | "subscription.note.signingIn"
  | "subscription.note.timeout"
  | "subscription.note.failed"
  | "subscription.note.apiKey"
  | "subscription.limit.month"
  | "subscription.limit.week"
  | "subscription.limit.day"
  | "subscription.limit.hours"
  | "subscription.limit.minutes"
  | "subscription.limit.allModels"
  | "subscription.limit.used"
  | "subscription.limit.exhausted"
  | "subscription.limit.unused"
  | "subscription.limit.label"
  | "subscription.reset.at"
  | "subscription.reset.due"
  | "subscription.reset.today"
  | "subscription.reset.tomorrow"
  | "subscription.balance"
  | "subscription.balance.spent"
  | "subscription.credits"
  | "subscription.credits.unlimited"
  | "subscription.refresh"
  | "subscription.signIn.open"
  | "subscription.signIn.waiting"
  | "subscription.signIn.failed"
  | "subscription.signOut.failed"
  | "subscription.signOut.open"
  | "subscription.signOut.confirm";

/** The programs by the name their makers give them. */
export const SUBSCRIPTION_NAMES: Readonly<Record<string, string>> = {
  antigravity: "Antigravity",
  claude: "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
  dsh: "DeepSeek Harness",
};

export function subscriptionName(kind: string): string {
  return SUBSCRIPTION_NAMES[kind] ?? kind;
}
