import { useCallback, useEffect, useState } from "react";

import type { Subscription } from "../contracts";
import { SubscriptionList } from "../SubscriptionList";
import { InstallSheet } from "./InstallSheet";
import { viewerApi } from "./viewerApi";
import { viewerLocale, viewerText as t } from "./viewerText";

const unchecked = (kind: string): Subscription => ({
  balances: [],
  checkedAt: 0,
  checking: true,
  credits: "",
  installed: false,
  kind,
  limits: [],
  login: "unknown",
  plan: "",
  problem: "",
  version: "",
});

export function Viewer() {
  const [items, setItems] = useState<Subscription[]>([]);
  const [problem, setProblem] = useState<
    "subscription.viewer.lost" | "subscription.signIn.failed" | "subscription.signOut.failed"
  >();
  const [installing, setInstalling] = useState<string>();

  const change = useCallback(
    (kind: string, values: Partial<Subscription>) =>
      setItems((all) => all.map((item) => (item.kind === kind ? { ...item, ...values } : item))),
    [],
  );
  const check = useCallback(
    async (kind: string) => {
      change(kind, { checking: true });
      try {
        change(kind, { ...(await viewerApi.check(kind)), checking: false });
      } catch {
        change(kind, { checkedAt: 1, checking: false, problem: "failed" });
      }
    },
    [change],
  );
  const signIn = async (kind: string) => {
    setProblem(undefined);
    change(kind, { signingIn: true });
    const { result } = await viewerApi.signIn(kind).catch(() => ({ result: "failed" }));
    change(kind, { signingIn: false });
    if (result !== "done" && result !== "timeout") setProblem("subscription.signIn.failed");
    void check(kind);
  };
  const signOut = async (kind: string) => {
    setProblem(undefined);
    change(kind, { checking: true });
    const { result } = await viewerApi.signOut(kind).catch(() => ({ result: "failed" }));
    if (result !== "done") setProblem("subscription.signOut.failed");
    void check(kind);
  };

  useEffect(() => {
    viewerApi.kinds().then(
      (kinds) => {
        setItems(kinds.map(unchecked));
        kinds.forEach((kind) => void check(kind));
      },
      () => setProblem("subscription.viewer.lost"),
    );
  }, [check]);

  // Back from the maker's page: the program may be signed in although its own window is still open.
  const waiting = items.flatMap((item) => (item.signingIn ? [item.kind] : [])).join();
  useEffect(() => {
    if (!waiting) return;
    const look = () => waiting.split(",").forEach((kind) => void check(kind));
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [check, waiting]);

  const busy = items.some((item) => item.checking);
  return (
    <main className="viewer">
      <header className="viewer__top">
        <h1>{t("subscription.title")}</h1>
        <button
          disabled={busy || !items.length}
          onClick={() => items.forEach((item) => void check(item.kind))}
          type="button"
        >
          {t(busy ? "subscription.state.checking" : "subscription.refreshAll")}
        </button>
      </header>
      {problem ? <p role="alert">{t(problem)}</p> : null}
      <SubscriptionList
        items={items}
        locale={viewerLocale}
        onRefresh={(kind) => void check(kind)}
        onSignIn={(kind) => void signIn(kind)}
        onSignOut={(kind) => void signOut(kind)}
        renderActions={(item) =>
          item.checkedAt && !item.installed ? (
            <button
              className="subscription-button"
              data-tone="main"
              onClick={() => setInstalling(item.kind)}
              type="button"
            >
              {t("subscription.install.open")}
            </button>
          ) : null
        }
        t={t}
      />
      {installing ? (
        <InstallSheet
          key={installing}
          kind={installing}
          onClose={() => setInstalling(undefined)}
          onInstalled={() => {
            setInstalling(undefined);
            void check(installing);
          }}
        />
      ) : null}
    </main>
  );
}
