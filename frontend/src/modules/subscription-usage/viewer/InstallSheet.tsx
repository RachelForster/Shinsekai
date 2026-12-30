import { useEffect, useRef, useState } from "react";

import { BrandMark } from "../BrandMark";
import { subscriptionName } from "../contracts";
import { viewerApi, type InstallPlan } from "./viewerApi";
import { installErrorText, viewerText as t } from "./viewerText";

interface InstallSheetProps {
  kind: string;
  onClose: () => void;
  /** The program is there now. */
  onInstalled: () => void;
}

/** What would be installed and from where; nothing runs before the user confirms it. */
export function InstallSheet({ kind, onClose, onInstalled }: InstallSheetProps) {
  const sheet = useRef<HTMLDialogElement>(null);
  const [plan, setPlan] = useState<InstallPlan>();
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    sheet.current?.showModal();
    viewerApi.prepare(kind).then(
      (value) => current && setPlan(value),
      () => current && setPlan({ error: "failed" }),
    );
    return () => {
      current = false;
    };
  }, [kind]);

  const install = async () => {
    if (!plan?.ticket) return;
    setInstalling(true);
    const result = await viewerApi.install(kind, plan.ticket).catch(() => ({ error: "failed" }));
    setInstalling(false);
    if (result.error) setError(result.error);
    else onInstalled();
  };

  const problem = error || plan?.error;
  const facts = [
    [t("subscription.install.package"), plan?.package],
    [t("subscription.install.version"), plan?.version],
    [t("subscription.install.source"), plan?.source],
    ["SHA-256", plan?.sha256],
  ].filter((fact): fact is [string, string] => Boolean(fact[1]));
  return (
    <dialog
      className="viewer-sheet"
      onCancel={(event) => {
        event.preventDefault();
        if (!installing) onClose();
      }}
      ref={sheet}
    >
      <h2>
        <BrandMark kind={kind} />
        {t("subscription.install.title", { name: subscriptionName(kind) })}
      </h2>
      {plan ? null : <p className="viewer-sheet__status">{t("subscription.install.preparing")}</p>}
      {facts.length && !problem ? (
        <dl>
          {facts.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {problem ? (
        <p className="viewer-sheet__problem" role="alert">
          {installErrorText(problem)}
        </p>
      ) : null}
      {installing ? (
        <div className="viewer-sheet__status" role="status">
          {t("subscription.install.running")}
          <div aria-hidden className="viewer-sheet__progress" />
        </div>
      ) : null}
      <footer>
        <button disabled={installing} onClick={onClose} type="button">
          {t(problem ? "subscription.install.close" : "subscription.install.cancel")}
        </button>
        {problem ? null : (
          <button className="viewer-main" disabled={!plan?.ticket || installing} onClick={install} type="button">
            {t("subscription.install.confirm")}
          </button>
        )}
      </footer>
    </dialog>
  );
}
