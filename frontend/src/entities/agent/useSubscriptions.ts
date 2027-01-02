import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { AgentSubscriptions } from "../../shared/platform/agentTypes";
import { agentApi, agentQueryKey } from "./repository";

const subscriptionsQueryKey = [...agentQueryKey, "subscriptions"];
/** While programs are being asked, and while they rest. */
const BUSY_POLL_MS = 1_000;
const IDLE_POLL_MS = 300_000;

type AccountAction = "refresh" | "signIn" | "signOut";

/** Plans and quotas of the assistants on the computer; they are asked only while something shows them. */
export function useSubscriptions({ enabled }: { enabled: boolean }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: subscriptionsQueryKey,
    queryFn: ({ signal }) => agentApi().listSubscriptions(signal),
    enabled,
    refetchInterval: ({ state }) =>
      state.data?.subscriptions.some((item) => item.checking || item.signingIn) ? BUSY_POLL_MS : IDLE_POLL_MS,
    retry: false,
  });
  const { mutate } = useMutation({
    mutationFn: ({ action, kind }: { action: AccountAction; kind?: string }): Promise<AgentSubscriptions> => {
      const api = agentApi();
      if (action === "refresh" || !kind) return api.refreshSubscriptions(kind);
      return action === "signIn" ? api.signInSubscription(kind) : api.signOutSubscription(kind);
    },
    // A poll that began before the request would bring the old state back.
    onMutate: () => queryClient.cancelQueries({ queryKey: subscriptionsQueryKey }),
    onSuccess: (data) => queryClient.setQueryData(subscriptionsQueryKey, data),
  });
  const items = query.data?.subscriptions ?? [];

  // Back from the maker's page: the program may be signed in although its own window is still open.
  const waiting = items.flatMap((item) => (item.signingIn ? [item.kind] : [])).join();
  useEffect(() => {
    if (!waiting) return;
    const look = () => waiting.split(",").forEach((kind) => mutate({ action: "refresh", kind }));
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [mutate, waiting]);

  return {
    items,
    failed: query.isError,
    refresh: (kind?: string) => mutate({ action: "refresh", kind }),
    signIn: (kind: string) => mutate({ action: "signIn", kind }),
    signOut: (kind: string) => mutate({ action: "signOut", kind }),
  };
}
