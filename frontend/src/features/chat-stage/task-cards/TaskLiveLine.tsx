import { LoaderCircle } from "lucide-react";

import { describeNow } from "../../../entities/agent/activityLabels";
import type { AgentTranscript } from "../../../entities/agent/events";
import { isStep } from "../../../entities/agent/ui/WorkLog";
import { useI18n } from "../../../shared/i18n";
import "./TaskLiveLine.css";

/** A running card is never still: what happens now, how many steps are done, and a line that keeps moving. */
export function TaskLiveLine({ now, transcript }: { now: number; transcript?: AgentTranscript }) {
  const { t } = useI18n();
  const activities = transcript?.activities ?? [];
  const { label, target } = describeNow(activities, now, t);
  const done = activities.filter((activity) => isStep(activity) && activity.status !== "running").length;
  return (
    <div aria-live="off" className="task-live">
      <p className="task-live__now" key={`${label}:${target}`}>
        <LoaderCircle aria-hidden />
        <strong>{label}</strong>
        {target ? <span title={target}>{target}</span> : null}
      </p>
      {done ? (
        <small className="task-live__done" key={done}>
          {t("agent.live.steps", { count: done })}
        </small>
      ) : null}
      <i aria-hidden className="task-live__track" />
    </div>
  );
}
