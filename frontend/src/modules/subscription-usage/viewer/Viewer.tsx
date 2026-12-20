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
  const [failed, setFailed] = useState(false);
  const [installing, setInstalling] = useState<string>();

  const check = useCallback(async (kind: string) => {
    const replace = (change: (item: Subscription) => Subscription) =>
      setItems((all) => all.map((item) => (item.kind === kind ? change(item) : item)));
    replace((item) => ({ ...item, checking: true }));
    try {
      const found = await viewerApi.check(kind);
      replace(() => ({ ...found, checking: false }));
    } catch {
      replace((item) => ({ ...item, checkedAt: item.checkedAt || 1, checking: false, problem: "failed" }));
    }
  }, []);

  useEffect(() => {
    viewerApi.kinds().then(
      (kinds) => {
        setItems(kinds.map(unchecked));
        kinds.forEach((kind) => void check(kind));
      },
      () => setFailed(true),
    );
  }, [check]);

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
      {failed ? <p role="alert">{t("subscription.viewer.lost")}</p> : null}
      <SubscriptionList
        items={items}
        locale={viewerLocale}
        onRefresh={(kind) => void check(kind)}
        renderActions={(item) =>
          item.checkedAt && !item.installed ? (
            <button className="viewer-main" onClick={() => setInstalling(item.kind)} type="button">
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
