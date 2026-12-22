import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";

import { agentApi } from "../../../entities/agent/repository";
import { useI18n } from "../../../shared/i18n";
import { formatPlatformError, platformErrorCode } from "../../../shared/platform/errors";
import "./TaskReplayButton.css";

const unavailable = (error: unknown) => platformErrorCode(error) === "BACKEND_UNAVAILABLE";

/**
 * Asks the running chat's character to say a finished task's result again. The chat
 * tells it once, when it is free (do-not-disturb and running behaviours hold it); the
 * button waits for each request, and disappears when the host has no runtime for it.
 */
export function TaskReplayButton({ taskId }: { taskId: string }) {
  const { t } = useI18n();
  const [hidden, setHidden] = useState(false);
  const inFlight = useRef(false); // a second click can land before the pending state renders
  const mutation = useMutation({
    mutationFn: () => agentApi().replayChatTask(taskId),
    onError: (error) => setHidden(unavailable(error)),
    onSettled: () => {
      inFlight.current = false;
    },
  });
  const ask = () => {
    if (inFlight.current) return;
    inFlight.current = true;
    mutation.mutate();
  };
  if (hidden) return null;
  return (
    <div className="task-replay">
      <button className="task-replay__button" disabled={mutation.isPending} onClick={ask} type="button">
        <RotateCcw aria-hidden />
        {t("agent.stageCards.replay")}
      </button>
      {mutation.isSuccess ? (
        <p className="task-replay__note" role="status">
          {t("agent.stageCards.replayAsked")}
        </p>
      ) : null}
      {mutation.error ? (
        <p className="agent-error" role="alert">
          {formatPlatformError(mutation.error, t)}
        </p>
      ) : null}
    </div>
  );
}
