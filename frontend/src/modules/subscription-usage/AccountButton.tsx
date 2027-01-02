import { useEffect, useState } from "react";

import type { Subscription, SubscriptionTranslate } from "./contracts";

const CONFIRM_MS = 4000;

interface AccountButtonProps {
  item: Subscription;
  t: SubscriptionTranslate;
  onSignIn?: (kind: string) => void;
  onSignOut?: (kind: string) => void;
}

/** Signs out where the program is signed in, and in where it is not: never both at once. */
export function AccountButton({ item, onSignIn, onSignOut, t }: AccountButtonProps) {
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (!asked) return;
    const timer = window.setTimeout(() => setAsked(false), CONFIRM_MS);
    return () => window.clearTimeout(timer);
  }, [asked]);
  if (!item.checkedAt || !item.installed) return null;
  if (item.login === "no" && onSignIn) {
    return (
      <button
        className="subscription-button"
        data-tone="main"
        disabled={item.signingIn}
        onClick={() => onSignIn(item.kind)}
        type="button"
      >
        {t(item.signingIn ? "subscription.signIn.waiting" : "subscription.signIn.open")}
      </button>
    );
  }
  if (item.login !== "yes" || !onSignOut) return null;
  return (
    <button
      className="subscription-button"
      data-tone={asked ? "danger" : undefined}
      disabled={item.checking}
      onBlur={() => setAsked(false)}
      onClick={() => {
        setAsked(!asked);
        if (asked) onSignOut(item.kind);
      }}
      type="button"
    >
      {t(asked ? "subscription.signOut.confirm" : "subscription.signOut.open")}
    </button>
  );
}
