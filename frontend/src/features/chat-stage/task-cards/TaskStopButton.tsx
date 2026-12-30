import { useMutation } from "@tanstack/react-query";
import { Square } from "lucide-react";

import { agentApi } from "../../../entities/agent/repository";
import { useI18n } from "../../../shared/i18n";
import type { AgentTask } from "../../../shared/platform/agentTypes";
import { formatPlatformError } from "../../../shared/platform/errors";
import "./TaskReplayButton.css";

export function TaskStopButton({ onStopped, task }: { onStopped: () => void; task: AgentTask }) {
  const { t } = useI18n();
  const stop = useMutation({ mutationFn: () => agentApi().cancelTask(task.taskId), onSettled: onStopped });
  return (
    <div className="task-replay">
      <button
        className="task-replay__button"
        disabled={stop.isPending || task.status === "cancelling"}
        onClick={() => stop.mutate()}
        type="button"
      >
        <Square aria-hidden />
        {t("agent.stop")}
      </button>
      {stop.error ? (
        <p className="agent-error" role="alert">
          {formatPlatformError(stop.error, t)}
        </p>
      ) : null}
    </div>
  );
}
