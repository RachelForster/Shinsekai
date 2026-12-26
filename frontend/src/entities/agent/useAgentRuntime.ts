import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { AgentApprovalLevel, AgentRuntimeSnapshot } from "../../shared/platform/agentTypes";
import { agentApi, agentQueryKey } from "./repository";

const runtimeQueryKey = [...agentQueryKey, "runtime"];

export function canResumeAgentQueue(snapshot?: AgentRuntimeSnapshot) {
  if (snapshot?.status !== "ready") return false;
  return snapshot.queueNeedsBuiltin === false || (!snapshot.configurationChanged && !!snapshot.modelRef);
}

/** The assistant's state and the few controls the user has over it outside its own panel. */
export function useAgentRuntime({ enabled, interval }: { enabled: boolean; interval: number }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: runtimeQueryKey,
    queryFn: ({ signal }) => agentApi().runtime(signal),
    enabled,
    refetchInterval: enabled ? interval : false,
    retry: false,
  });
  const accept = (snapshot: AgentRuntimeSnapshot) => queryClient.setQueryData(runtimeQueryKey, snapshot);
  const apply = useMutation({ mutationFn: () => agentApi().start(), onSuccess: accept });
  const resume = useMutation({ mutationFn: () => agentApi().resumeQueue(), onSuccess: accept });
  const approval = useMutation({
    mutationFn: ({ confirmed, level }: { confirmed?: boolean; level: AgentApprovalLevel }) =>
      agentApi().setApprovalLevel(level, confirmed),
    // A poll that began before the change would show the old level again.
    onMutate: () => queryClient.cancelQueries({ queryKey: runtimeQueryKey }),
    onSuccess: accept,
  });
  return { snapshot: query.data, loadError: query.error, apply, resume, approval };
}

export type AgentRuntimeControls = ReturnType<typeof useAgentRuntime>;
