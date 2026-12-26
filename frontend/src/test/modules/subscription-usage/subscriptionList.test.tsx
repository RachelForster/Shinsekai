import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  SubscriptionList,
  SubscriptionSummary,
  type Subscription,
  type SubscriptionTranslate,
} from "../../../modules/subscription-usage";
import { limitName, percentText, resetText, spentShare } from "../../../modules/subscription-usage/limitText";
import { subscriptionZhCNMessages as messages } from "../../../shared/i18n/messages/zh_CN/subscription";

const t: SubscriptionTranslate = (key, values = {}) => {
  let text: string = messages[key];
  for (const [name, value] of Object.entries(values)) text = text.replace(`{${name}}`, String(value));
  return text;
};

const WEEK = 10_080;
const limit = (change: object) => ({ group: "", minutes: WEEK, resetsAt: null, scope: "", used: 10, ...change });
const program = (change: Partial<Subscription>): Subscription => ({
  balances: [],
  checkedAt: 1,
  credits: "",
  installed: true,
  kind: "codex",
  limits: [],
  login: "yes",
  plan: "",
  problem: "",
  version: "1.0.0",
  ...change,
});

const list = (items: Subscription[], more: object = {}) =>
  render(<SubscriptionList items={items} locale="zh-CN" t={t} {...more} />);

describe("SubscriptionSummary", () => {
  it("shows what runs out first, and leaves out programs without figures", () => {
    const items = [
      program({ kind: "claude", limits: [limit({ minutes: 300, used: 20 }), limit({ used: 80 })], plan: "Pro" }),
      program({ kind: "codex", login: "no" }),
      program({ balances: [{ amount: "25", currency: "CNY", spent: "75" }], kind: "dsh" }),
    ];
    render(<SubscriptionSummary items={items} locale="zh-CN" t={t} />);
    const [claude, dsh, ...others] = screen.getAllByRole("listitem");
    expect(others).toEqual([]);
    expect(claude).toHaveTextContent("已用 80%");
    expect(claude).toHaveAttribute("title", "Claude Code · Pro · 每周");
    expect(dsh).toHaveTextContent("¥25.00");
  });

  it("takes no room when there is nothing to show", () => {
    const { container } = render(<SubscriptionSummary items={[program({})]} locale="zh-CN" t={t} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("SubscriptionList", () => {
  it("shows one meter per quota window, and a full one as used up", () => {
    list([program({ kind: "claude", limits: [limit({ minutes: 300, used: 100 }), limit({ scope: "Fable" })] })]);
    const row = within(screen.getByRole("region", { name: "Claude Code" }));
    expect(row.getAllByRole("progressbar")).toHaveLength(2);
    expect(row.getByText("每周 · Fable")).toBeVisible();
    expect(row.getByText(messages["subscription.limit.exhausted"])).toBeVisible();
  });

  it("gives models nobody has used yet a single meter", () => {
    const unused = { group: "Claude and GPT models", used: 0 };
    const limits = [limit({ group: "Gemini Models" }), limit(unused), limit({ ...unused, minutes: 300 })];
    list([program({ kind: "antigravity", limits })]);
    expect(screen.getAllByRole("progressbar")).toHaveLength(2);
    expect(screen.getByText("每周 · Gemini")).toBeVisible();
    expect(screen.getByText("Claude and GPT")).toBeVisible();
  });

  it("shows prepaid money and what was spent of it", () => {
    list([program({ balances: [{ amount: "25", currency: "CNY", spent: "75" }], kind: "dsh" })]);
    expect(screen.getByText("¥25.00")).toBeVisible();
    expect(screen.getByRole("progressbar")).toHaveValue(75);
  });

  it("explains a program without figures and offers what the host adds", () => {
    const onRefresh = vi.fn();
    const items = [program({ login: "no" }), program({ installed: false, kind: "cursor", login: "no" })];
    const renderActions = (item: Subscription) => (item.installed ? null : <button type="button">install</button>);
    list(items, { onRefresh, renderActions });
    expect(screen.getByText(messages["subscription.note.signIn"])).toBeVisible();
    const cursor = within(screen.getByRole("region", { name: "Cursor" }));
    expect(cursor.getByRole("button", { name: "install" })).toBeVisible();
    fireEvent.click(cursor.getByRole("button", { name: /Cursor/ }));
    expect(onRefresh).toHaveBeenCalledWith("cursor");
  });

  it("offers signing in or signing out, never both", () => {
    const onSignIn = vi.fn();
    const onSignOut = vi.fn();
    const items = [
      program({}),
      program({ kind: "claude", login: "no" }),
      program({ kind: "cursor", login: "api" }),
      program({ installed: false, kind: "dsh", login: "no" }),
    ];
    list(items, { onSignIn, onSignOut });
    const buttons = (name: string) => within(screen.getByRole("region", { name })).queryAllByRole("button");
    expect(["Codex", "Claude Code", "Cursor", "DeepSeek Harness"].map((name) => buttons(name).length)).toEqual([
      1, 1, 0, 0,
    ]);
    fireEvent.click(screen.getByRole("button", { name: messages["subscription.signIn.open"] }));
    expect(onSignIn).toHaveBeenCalledWith("claude");
    // Signing out takes a second click, on a button that says so.
    fireEvent.click(screen.getByRole("button", { name: messages["subscription.signOut.open"] }));
    expect(onSignOut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: messages["subscription.signOut.confirm"] }));
    expect(onSignOut).toHaveBeenCalledWith("codex");
  });

  it("forgets the first click on sign out when the user goes elsewhere", () => {
    list([program({})], { onSignOut: vi.fn() });
    const button = screen.getByRole("button");
    fireEvent.click(button);
    fireEvent.blur(button);
    expect(button).toHaveTextContent(messages["subscription.signOut.open"]);
  });

  it("waits while the sign-in window is open", () => {
    list([program({ login: "no", signingIn: true })], { onSignIn: vi.fn() });
    expect(screen.getByRole("button", { name: messages["subscription.signIn.waiting"] })).toBeDisabled();
    expect(screen.getByText(messages["subscription.note.signingIn"])).toBeVisible();
  });

  it("cannot be refreshed twice at once, and not at all without a handler", () => {
    const view = list([program({ checking: true })], { onRefresh: vi.fn() });
    expect(screen.getByRole("button")).toBeDisabled();
    view.rerender(<SubscriptionList items={[program({})]} locale="zh-CN" t={t} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("limit texts", () => {
  const now = new Date(2026, 11, 20, 16, 0).getTime();
  const at = (...time: [number, number, number, number]) => new Date(...time).getTime() / 1000;

  it("names the reset by its distance", () => {
    const reset = (resetsAt: number) => resetText(limit({ resetsAt }), now, t, "zh-CN");
    expect(reset(at(2026, 11, 20, 18))).toContain(t("subscription.reset.today", { time: "18:00" }));
    expect(reset(at(2026, 11, 21, 0))).toContain(t("subscription.reset.tomorrow", { time: "00:00" }));
    expect(reset(at(2026, 11, 21, 3))).toContain(t("subscription.reset.tomorrow", { time: "03:00" }));
    expect(reset(at(2026, 11, 23, 17))).toContain("周三 17:00");
    expect(reset(at(2026, 11, 27, 16))).toContain("12/27 16:00");
    expect(reset(at(2026, 11, 20, 15))).toBe(t("subscription.reset.due"));
  });

  it("gives a billing month its day and no time", () => {
    const month = limit({ minutes: 43_200, resetsAt: Date.UTC(2027, 0, 19) / 1000, scope: "all" });
    expect(resetText(month, now, t, "zh-CN")).toBe(t("subscription.reset.at", { time: "1/19" }));
    expect(limitName(month, t)).toBe("每月 · 所有模型");
  });

  it("never rounds to nothing or to everything", () => {
    expect([0, 0.01, 19.84, 99.99, 100].map((used) => percentText(used, "en"))).toEqual([
      "0%",
      "<0.1%",
      "19.8%",
      ">99.9%",
      "100%",
    ]);
    expect(spentShare({ amount: "0", currency: "CNY", spent: "0" })).toBeUndefined();
    expect(spentShare({ amount: "5", currency: "CNY", spent: "" })).toBeUndefined();
  });
});
