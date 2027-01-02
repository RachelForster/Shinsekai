import { useState } from "react";

import type { AgentApprovalLevel } from "../../shared/platform/agentTypes";
import type { AgentRuntimeControls } from "./useAgentRuntime";

export const APPROVAL_LEVELS: readonly AgentApprovalLevel[] = ["manual", "auto", "full"];

/** The permission level and how it changes: full access only after the user accepted its warning. */
export function useApprovalLevel({ approval, snapshot }: AgentRuntimeControls) {
  const [warning, setWarning] = useState(false);
  const level = snapshot?.approvalLevel;
  return {
    level,
    error: approval.error,
    pending: approval.isPending,
    /** The warning is in front of the user. */
    warning,
    choose: (next: AgentApprovalLevel) => {
      approval.reset();
      const changed = next !== level;
      setWarning(changed && next === "full");
      if (changed && next !== "full") approval.mutate({ level: next });
    },
    answerWarning: (accepted: boolean) => {
      if (accepted) approval.mutate({ confirmed: true, level: "full" }, { onSuccess: () => setWarning(false) });
      else {
        approval.reset();
        setWarning(false);
      }
    },
  };
}

export type ApprovalLevelControls = ReturnType<typeof useApprovalLevel>;
