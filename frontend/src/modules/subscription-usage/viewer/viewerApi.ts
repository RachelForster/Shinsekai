import type { Subscription } from "../contracts";

export interface InstallPlan {
  package?: string;
  version?: string;
  source?: string;
  sha256?: string;
  ticket?: string;
  error?: string;
}

/** The secret of this window's own server comes in the address and is taken out of sight at once. */
const token = window.location.hash.slice(1);
window.history.replaceState(null, "", window.location.pathname);

async function ask<T>(path: string, body: Record<string, string> = {}): Promise<T> {
  const response = await fetch(path, {
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", "X-Viewer-Token": token },
    method: "POST",
  });
  return (await response.json()) as T;
}

export const viewerApi = {
  check: (kind: string) => ask<Subscription>("/check", { kind }),
  install: (kind: string, ticket: string) => ask<{ error?: string }>("/install", { kind, ticket }),
  kinds: () => ask<string[]>("/kinds"),
  /** Answers once the sign-in window is closed. */
  signIn: (kind: string) => ask<{ result: string }>("/sign-in", { kind }),
  signOut: (kind: string) => ask<{ result: string }>("/sign-out", { kind }),
  prepare: (kind: string) => ask<InstallPlan>("/prepare", { kind }),
};
