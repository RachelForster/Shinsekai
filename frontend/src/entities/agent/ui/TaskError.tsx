import type { AgentError } from "../../../shared/platform/agentTypes";
import { useI18n } from "../../../shared/i18n";
import "./agent-ui.css";
import "./TaskError.css";

export function TaskError({ error }: { error: AgentError }) {
  const { t } = useI18n();
  const wallTimeExceeded =
    error.code === "LIMIT_EXCEEDED" &&
    (error.details?.limit === "wallTimeMs" || error.message === "Agent wall time limit was reached");
  const limitMs = error.details?.limitMs;
  const message = wallTimeExceeded
    ? typeof limitMs === "number" && Number.isFinite(limitMs) && limitMs > 0
      ? t("agent.wallTimeExceededWithLimit", { seconds: Math.ceil(limitMs / 1000) })
      : t("agent.wallTimeExceeded")
    : error.code === "ESCALATED"
      ? t("agent.escalated")
      : error.code === "HANDOFF_BLOCKED"
        ? t("agent.handoffBlocked")
        : error.details?.reason === "executor_unknown"
          ? t("agent.executorUnknown", { executor: String(error.details.executor) })
          : error.message;
  return (
    <p className="agent-error" role="alert">
      {message} <span className="agent-error__code">{error.code}</span>
    </p>
  );
}
