import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { getPluginLoadStatus, pluginLoadStatusQueryKey, pluginsQueryKey } from "./repository";

const PLUGIN_LOAD_POLL_INTERVAL_MS = 250;
const NON_RUNTIME_PLUGIN_QUERY_SCOPES = new Set(["app-update", "catalog", "mcp", "status"]);

export function isRuntimePluginQuery(queryKey: readonly unknown[]): boolean {
  return queryKey[0] === pluginsQueryKey[0] && !NON_RUNTIME_PLUGIN_QUERY_SCOPES.has(String(queryKey[1] ?? ""));
}

export interface UsePluginLoadSyncOptions {
  enabled?: boolean;
  onPluginsReady?: () => void;
}

export function usePluginLoadSync({ enabled = true, onPluginsReady }: UsePluginLoadSyncOptions = {}) {
  const queryClient = useQueryClient();
  const sawPendingRef = useRef(false);
  const lastCompletedAtRef = useRef<number | null>(null);
  const onPluginsReadyRef = useRef(onPluginsReady);

  useEffect(() => {
    onPluginsReadyRef.current = onPluginsReady;
  }, [onPluginsReady]);

  const statusQuery = useQuery({
    enabled,
    queryFn: getPluginLoadStatus,
    queryKey: pluginLoadStatusQueryKey,
    refetchInterval: (query) => {
      if (query.state.status === "error") {
        return false;
      }
      const status = query.state.data?.status;
      return status === "ready" || status === "error" ? false : PLUGIN_LOAD_POLL_INTERVAL_MS;
    },
    retry: false,
    staleTime: 0,
  });

  const status = statusQuery.data?.status;
  const completedAt = statusQuery.data?.completedAt;

  useEffect(() => {
    if (!enabled || !status) {
      return;
    }
    if (status === "idle" || status === "loading") {
      sawPendingRef.current = true;
      return;
    }
    const numericCompletedAt = typeof completedAt === "number" && completedAt > 0 ? completedAt : null;
    const completedAtChanged =
      numericCompletedAt !== null &&
      lastCompletedAtRef.current !== null &&
      lastCompletedAtRef.current !== numericCompletedAt;
    if (numericCompletedAt !== null) {
      lastCompletedAtRef.current = numericCompletedAt;
    }
    if (sawPendingRef.current || completedAtChanged) {
      sawPendingRef.current = false;
      void queryClient.invalidateQueries({
        predicate: (query) => isRuntimePluginQuery(query.queryKey),
        queryKey: pluginsQueryKey,
      });
      if (status === "ready") {
        onPluginsReadyRef.current?.();
      }
    }
  }, [completedAt, enabled, queryClient, status]);

  return statusQuery;
}
