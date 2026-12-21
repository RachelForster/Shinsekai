import { ApprovalLevels } from "../../../entities/agent/ui/ApprovalLevels";
import { useAgentRuntime } from "../../../entities/agent/useAgentRuntime";
import { useApprovalLevel } from "../../../entities/agent/useApprovalLevel";
import { useI18n } from "../../../shared/i18n";
import { formatPlatformError } from "../../../shared/platform/errors";
import { Button } from "../../../shared/ui";

const REFRESH_MS = 5000;

/** The assistant's permission level. It applies at once, like on the chat stage, not with the page's draft. */
export function AgentPermissionLevel() {
  const { t } = useI18n();
  const runtime = useAgentRuntime({ enabled: true, interval: REFRESH_MS });
  const approval = useApprovalLevel(runtime);
  const error = approval.error ?? (approval.level ? null : runtime.loadError);
  return (
    <div className="agent-permission-level">
      <h3 className="section__title">{t("agent.level.title")}</h3>
      <p className="section__description">{t("agent.level.hint")}</p>
      {approval.level ? (
        <ApprovalLevels disabled={approval.pending} level={approval.level} onChoose={approval.choose} />
      ) : null}
      {approval.warning ? (
        <section aria-label={t("agent.fullAccess.title")} className="agent-permission-level__warning">
          <strong>{t("agent.fullAccess.title")}</strong>
          <p>{t("agent.fullAccess.text")}</p>
          <Button disabled={approval.pending} onClick={() => approval.answerWarning(true)}>
            {t("agent.fullAccess.accept")}
          </Button>
          <Button disabled={approval.pending} onClick={() => approval.answerWarning(false)}>
            {t("agent.fullAccess.decline")}
          </Button>
        </section>
      ) : null}
      {error ? (
        <p className="agent-permission-level__error" role="alert">
          {formatPlatformError(error, t)}
        </p>
      ) : null}
    </div>
  );
}
