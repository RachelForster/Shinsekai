import { useI18n, type MessageKey } from "../../../shared/i18n";
import type { AgentRuntimeSnapshot } from "../../../shared/platform/agentTypes";
import { Button } from "../../../shared/ui";
import "./agent-ui.css";

const NAMED_PHASES = ["configure", "verify", "download", "extract"];

const isPreparing = (snapshot: AgentRuntimeSnapshot) =>
  snapshot.status === "preparing" ||
  snapshot.executors?.find((entry) => entry.id === "builtin")?.installation === "preparing";

const isDown = (snapshot: AgentRuntimeSnapshot) => snapshot.status === "error" || snapshot.status === "idle";

/** The assistant cannot take a job yet. */
export const isAgentUnready = (snapshot?: AgentRuntimeSnapshot) =>
  !!snapshot && (isPreparing(snapshot) || isDown(snapshot));

/** How far the assistant is with getting ready, or why it is not, with the way to try again. */
export function AgentPreparation({
  onPrepare,
  pending,
  snapshot,
}: {
  onPrepare: () => void;
  pending: boolean;
  snapshot: AgentRuntimeSnapshot;
}) {
  const { t } = useI18n();
  return (
    <>
      {isPreparing(snapshot) ? (
        <div className="agent-notice" role="status">
          <span>
            {NAMED_PHASES.includes(snapshot.phase)
              ? t(`agent.phase.${snapshot.phase}` as MessageKey)
              : t("agent.preparing")}
          </span>
          <progress aria-label={t("agent.preparing")} max={1} value={snapshot.progress} />
        </div>
      ) : null}
      {isDown(snapshot) ? (
        <div className="agent-notice">
          <p>{snapshot.error?.message ?? t("agent.notReady")}</p>
          <Button loading={pending} onClick={onPrepare}>
            {t("agent.retryPrepare")}
          </Button>
        </div>
      ) : null}
    </>
  );
}
