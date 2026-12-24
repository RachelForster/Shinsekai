import { CircleCheck, CircleDashed, CircleSlash, LoaderCircle } from "lucide-react";

import { useI18n, type MessageKey } from "../../../shared/i18n";
import type { AgentTaskStatus } from "../../../shared/platform/agentTypes";
import { isTerminal, type AgentPlanStep } from "../events";
import "./WorkPlan.css";

const ICONS = {
  pending: CircleDashed,
  in_progress: LoaderCircle,
  completed: CircleCheck,
  stopped: CircleSlash,
};

/** A step still marked as running once the task ended: done if the task succeeded, left undone otherwise. */
function settled(step: AgentPlanStep, status: AgentTaskStatus): keyof typeof ICONS {
  if (step.status !== "in_progress" || !isTerminal(status)) return step.status;
  return status === "succeeded" ? "completed" : "stopped";
}

/** The assistant's own step list, kept current while it works. */
export function WorkPlan({ plan, status }: { plan: readonly AgentPlanStep[]; status: AgentTaskStatus }) {
  const { t } = useI18n();
  if (!plan.length) return null;
  return (
    <ol aria-label={t("agent.work.plan")} className="agent-plan">
      {plan.map((step, index) => {
        const state = settled(step, status);
        const Icon = ICONS[state];
        return (
          <li aria-current={state === "in_progress" ? "step" : undefined} data-state={state} key={index}>
            <Icon aria-label={t(`agent.work.step.${state}` as MessageKey)} role="img" />
            <span>{step.title}</span>
          </li>
        );
      })}
    </ol>
  );
}
