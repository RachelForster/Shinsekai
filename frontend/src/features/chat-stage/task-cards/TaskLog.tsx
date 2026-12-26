import { isTerminal, type AgentTranscript } from "../../../entities/agent/events";
import { isStep, WorkLog } from "../../../entities/agent/ui/WorkLog";
import { useI18n } from "../../../shared/i18n";
import type { AgentTaskStatus } from "../../../shared/platform/agentTypes";
import { useFollowScroll } from "../hooks/useFollowScroll";

/** What a task did so far. The last thing a finished one says is its result, which the card shows anyway. */
export function taskSteps(transcript: AgentTranscript | undefined, status: AgentTaskStatus) {
  if (!transcript || !isTerminal(status)) return transcript;
  const timeline = transcript.timeline.filter(
    ({ id, kind }) =>
      kind !== "activity" || transcript.activities.some((item) => item.activityId === id && isStep(item)),
  );
  if (timeline[timeline.length - 1]?.kind === "message") timeline.pop();
  return { ...transcript, timeline };
}

/** A task's thinking and actions on its card, for where no work window shows them. */
export function TaskLog({
  id,
  status,
  transcript,
}: {
  id: string;
  status: AgentTaskStatus;
  transcript?: AgentTranscript;
}) {
  const { t } = useI18n();
  const follow = useFollowScroll(String(transcript?.nextSeq));
  return (
    <div aria-live="off" className="task-card__log" id={id} tabIndex={0} {...follow}>
      {transcript && (transcript.timeline.length || status === "running") ? (
        <WorkLog status={status} transcript={transcript} />
      ) : (
        <p>{t("agent.work.waiting")}</p>
      )}
    </div>
  );
}
