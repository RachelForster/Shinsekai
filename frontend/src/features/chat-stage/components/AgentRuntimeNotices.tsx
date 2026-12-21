import type { ReactNode } from "react";

import type { AgentRuntimeControls } from "../../../entities/agent/useAgentRuntime";
import { useI18n } from "../../../shared/i18n";
import { formatPlatformError } from "../../../shared/platform/errors";
import { Button } from "../../../shared/ui";

/** The assistant takes no task until the user presses one of these buttons. */
export const needsUser = ({ snapshot }: AgentRuntimeControls) =>
  !!snapshot && (snapshot.configurationChanged || snapshot.queuePaused);

function Notice({ children, text }: { children: ReactNode; text: string }) {
  return (
    <div className="agent-work-notice" role="status">
      <p>{text}</p>
      {children}
    </div>
  );
}

export function AgentRuntimeNotices({ runtime }: { runtime: AgentRuntimeControls }) {
  const { t } = useI18n();
  const { apply, resume, snapshot } = runtime;
  const error = apply.error ?? resume.error;
  if (!snapshot) return null;
  return (
    <>
      {snapshot.configurationChanged ? (
        <Notice text={t("agent.work.needsApply")}>
          <Button loading={apply.isPending} onClick={() => apply.mutate()}>
            {t("agent.applyConfiguration")}
          </Button>
        </Notice>
      ) : null}
      {snapshot.queuePaused ? (
        <Notice text={t("agent.work.needsResume")}>
          <Button
            disabled={snapshot.status !== "ready" || snapshot.configurationChanged}
            loading={resume.isPending}
            onClick={() => resume.mutate()}
          >
            {t("agent.resumeQueue")}
          </Button>
        </Notice>
      ) : null}
      {error ? (
        <p className="agent-error" role="alert">
          {formatPlatformError(error, t)}
        </p>
      ) : null}
    </>
  );
}
