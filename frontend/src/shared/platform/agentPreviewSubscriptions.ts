import type { Subscription, UsageLimit } from "../../modules/subscription-usage";
import type { AgentPlatform } from "./agentTypes";

const DAY = 86_400;

/** Made-up programs for the browser preview, where no computer can be asked. */
export function createPreviewSubscriptions(): Pick<
  AgentPlatform,
  "listSubscriptions" | "refreshSubscriptions" | "signInSubscription" | "signOutSubscription"
> {
  const now = Math.floor(Date.now() / 1000);
  const week = (used: number, scope = ""): UsageLimit => ({
    group: "",
    minutes: 10_080,
    used,
    resetsAt: now + 3 * DAY,
    scope,
  });
  const program = (kind: string, values: Partial<Subscription>): Subscription => ({
    kind,
    installed: true,
    login: "yes",
    plan: "",
    limits: [],
    balances: [],
    credits: "",
    version: "1.0.0",
    problem: "",
    checkedAt: now,
    ...values,
  });
  const items = [
    program("claude", { plan: "Max 5x", limits: [{ ...week(34), minutes: 300, resetsAt: now + 7200 }, week(61)] }),
    program("codex", { plan: "Plus", limits: [week(82)] }),
    program("antigravity", { login: "no" }),
    program("cursor", { installed: false, login: "unknown", version: "" }),
    program("dsh", { balances: [{ currency: "CNY", amount: "18.40", spent: "31.60" }] }),
  ];
  const answer = async () => ({ subscriptions: items.map((item) => ({ ...item })) });
  const signed = (login: Subscription["login"]) => (kind: string) => {
    items.filter((item) => item.kind === kind).forEach((item) => (item.login = login));
    return answer();
  };
  return {
    listSubscriptions: answer,
    refreshSubscriptions: answer,
    signInSubscription: signed("yes"),
    signOutSubscription: signed("no"),
  };
}
