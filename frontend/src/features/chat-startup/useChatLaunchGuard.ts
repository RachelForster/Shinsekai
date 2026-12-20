import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { isRemoteBridgeLive } from "../../shared/platform/platform";
import type { ChatRuntimeProcessState, ChatSnapshot } from "../../shared/platform/types";
import {
  chatRuntimeStatusQueryKey,
  getChatRuntimeStatus,
  runtimeStatusFromSnapshot,
} from "../../entities/chat/repository";
import { useChatRuntimeClosing } from "./runtimeState";

const RUNTIME_STATUS_POLL_INTERVAL_MS = 1200;
/** A phone connected to a computer: the chat may be started over there at any time. */
const REMOTE_IDLE_POLL_INTERVAL_MS = 5000;

interface ChatLaunchGuard {
  runtimeState: ChatRuntimeProcessState["state"] | undefined;
  refreshRuntimeStatus: () => Promise<void>;
  runtimeLaunchDisabled: boolean;
  runtimeClosing: boolean;
  updateRuntimeStatusFromSnapshot: (snapshot: ChatSnapshot) => Promise<ChatRuntimeProcessState>;
}

export function useChatLaunchGuard(): ChatLaunchGuard {
  const queryClient = useQueryClient();
  const localRuntimeClosing = useChatRuntimeClosing();
  const runtimeStatusQuery = useQuery({
    queryFn: getChatRuntimeStatus,
    queryKey: chatRuntimeStatusQueryKey,
    refetchInterval: (query) => {
      const state = query.state.data?.state;
      if (localRuntimeClosing || state === "running" || state === "closing") return RUNTIME_STATUS_POLL_INTERVAL_MS;
      return isRemoteBridgeLive(query.state.status === "error") ? REMOTE_IDLE_POLL_INTERVAL_MS : false;
    },
    refetchOnWindowFocus: () => isRemoteBridgeLive(),
  });

  const updateRuntimeStatusFromSnapshot = useCallback(
    async (snapshot: ChatSnapshot) => {
      const runtimeStatus = runtimeStatusFromSnapshot(snapshot);
      await queryClient.cancelQueries({ exact: true, queryKey: chatRuntimeStatusQueryKey });
      queryClient.setQueryData(chatRuntimeStatusQueryKey, runtimeStatus);
      return runtimeStatus;
    },
    [queryClient],
  );

  const runtimeClosing = localRuntimeClosing || runtimeStatusQuery.data?.state === "closing";
  const runtimeLaunchDisabled = runtimeClosing || runtimeStatusQuery.data?.state === "running";

  const refreshRuntimeStatus = useCallback(async () => {
    await runtimeStatusQuery.refetch();
  }, [runtimeStatusQuery.refetch]);

  return {
    runtimeState: runtimeStatusQuery.data?.state,
    refreshRuntimeStatus,
    runtimeLaunchDisabled,
    runtimeClosing,
    updateRuntimeStatusFromSnapshot,
  };
}
