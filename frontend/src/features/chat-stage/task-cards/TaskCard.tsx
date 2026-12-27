import { useId, useState } from "react";
import { ChevronDown, ChevronUp, Eye, FileText, X } from "lucide-react";

import { secondsSince } from "../../../entities/agent/activityLabels";
import { isTerminal, type AgentTranscript } from "../../../entities/agent/events";
import { InputPrompt } from "../../../entities/agent/ui/InputPrompt";
import { MessageText } from "../../../entities/agent/ui/MessageText";
import { TaskError } from "../../../entities/agent/ui/TaskError";
import { WorkPlan } from "../../../entities/agent/ui/WorkPlan";
import { useNow } from "../../../entities/agent/useNow";
import { useI18n, type MessageKey } from "../../../shared/i18n";
import type { AgentTask, AgentTaskStatus } from "../../../shared/platform/agentTypes";
import { AgentQuestionNote } from "../components/AgentQuestion";
import { TaskArtifacts } from "./TaskArtifacts";
import { TaskLiveLine } from "./TaskLiveLine";
import { TaskLog, taskSteps } from "./TaskLog";
import { TaskReplayButton } from "./TaskReplayButton";
import { TaskStopButton } from "./TaskStopButton";
import type { ChatTaskCard } from "./useChatTaskCards";
import "./TaskCard.css";

/** Results longer than this start folded; the toggle shows the rest. */
const FOLDED_RESULT_CHARS = 180;
const FOLDED_RESULT_LINES = 4;

const statusKey = (status: AgentTaskStatus) => `agent.status.${status}` as MessageKey;

function resultText(task: AgentTask, transcript: AgentTranscript | undefined): string {
  const summary = task.result?.summary?.trim();
  if (summary) return summary;
  if (!isTerminal(task.status)) return "";
  const messages = transcript?.messages.filter((message) => message.complete && message.text.trim()) ?? [];
  return messages[messages.length - 1]?.text.trim() ?? "";
}

/** How long the task has been going, like 1:05. */
function elapsed(since: string, now: number) {
  const seconds = secondsSince(since, now);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Files the task wrote on the computer. */
function writtenFiles(task: AgentTask): string[] {
  const written = (task.result?.effects ?? [])
    .filter((effect) => effect.state === "applied" && effect.resourceRef)
    .map((effect) => effect.resourceRef as string);
  return [...new Set(written)];
}

export function TaskCard({
  alone = false,
  card,
  canReplay = false,
  onAnswer,
  onAnswered,
  onDismiss,
  onWatch,
}: {
  /** No dialog and no work window goes with the card: it asks, stops, shows the steps and opens files itself. */
  alone?: boolean;
  card: ChatTaskCard;
  /** The running chat can tell a finished task's result again. */
  canReplay?: boolean;
  /** Brings back the task's question, when the user put it aside. */
  onAnswer?: () => void;
  onAnswered: () => void;
  onDismiss: () => void;
  /** Opens the window with the task's steps and thinking. */
  onWatch?: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [watching, setWatching] = useState(false);
  const { attempts, head, transcript } = card;
  const terminal = isTerminal(head.status);
  const running = head.status === "running";
  const now = useNow(running);
  const input = terminal ? null : (transcript?.input ?? null);
  const expiredInput = terminal || input ? null : (transcript?.expiredInput ?? null);
  const steps = alone ? taskSteps(transcript, head.status) : undefined;
  const showsSteps = alone && (!terminal || !!steps?.timeline.length);
  const result = resultText(head, transcript);
  const foldable = result.length > FOLDED_RESULT_CHARS || result.split("\n").length > FOLDED_RESULT_LINES;
  const written = writtenFiles(head);
  const artifacts = head.result?.artifacts ?? [];
  return (
    <article aria-labelledby={`${id}-title`} className="task-card" data-status={head.status}>
      <header className="task-card__header">
        <span className="task-card__status">{t(statusKey(head.status))}</span>
        {running ? (
          <span className="task-card__time" role="timer">
            {elapsed(head.createdAt, now)}
          </span>
        ) : null}
        {expiredInput ? <span className="task-card__expired">{t("agent.stageCards.expired")}</span> : null}
        {onWatch || showsSteps ? (
          <button
            aria-controls={alone && watching ? `${id}-log` : undefined}
            aria-expanded={alone ? watching : undefined}
            className="task-card__watch"
            onClick={alone ? () => setWatching(!watching) : onWatch}
            type="button"
          >
            <Eye aria-hidden />
            {t("agent.work.watch")}
          </button>
        ) : null}
        {terminal ? (
          <button
            aria-label={t("agent.stageCards.dismiss")}
            className="task-card__dismiss"
            onClick={onDismiss}
            type="button"
          >
            <X aria-hidden />
          </button>
        ) : null}
      </header>
      <p className="task-card__title" id={`${id}-title`}>
        {head.input.text}
      </p>
      {attempts.length > 1 ? (
        <ol aria-label={t("agent.stageCards.attempts")} className="task-card__attempts">
          {attempts.map((attempt, index) => (
            <li data-status={attempt.status} key={attempt.taskId}>
              {t("agent.stageCards.attempt", { index: index + 1, status: t(statusKey(attempt.status)) })}
            </li>
          ))}
        </ol>
      ) : null}
      {terminal || !transcript?.plan.length ? null : (
        <div aria-live="off">
          <WorkPlan plan={transcript.plan} status={head.status} />
        </div>
      )}
      {running && !watching ? <TaskLiveLine now={now} transcript={transcript} /> : null}
      {watching && showsSteps ? <TaskLog id={`${id}-log`} status={head.status} transcript={steps} /> : null}
      {input && !alone ? <AgentQuestionNote onAnswer={onAnswer} /> : null}
      {input && alone ? (
        <InputPrompt key={input.inputRequestId} onAnswered={onAnswered} request={input} taskId={head.taskId} />
      ) : null}
      {expiredInput ? (
        <InputPrompt
          expired
          key={expiredInput.inputRequestId}
          onAnswered={onAnswered}
          request={expiredInput}
          taskId={head.taskId}
        />
      ) : null}
      {head.error ? <TaskError error={head.error} /> : null}
      {result ? (
        <section
          aria-label={t("agent.stageCards.result")}
          className="task-card__result"
          data-expanded={expanded || !foldable ? "true" : "false"}
        >
          <div className="task-card__result-body" id={`${id}-result`}>
            <MessageText markdown text={result} />
          </div>
          {foldable ? (
            <button
              aria-controls={`${id}-result`}
              aria-expanded={expanded}
              className="task-card__toggle"
              onClick={() => setExpanded((value) => !value)}
              type="button"
            >
              {expanded ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
              {t(expanded ? "agent.stageCards.showLess" : "agent.stageCards.showFull")}
            </button>
          ) : null}
        </section>
      ) : null}
      {written.length || artifacts.length ? (
        <section aria-label={t("agent.stageCards.files")} className="task-card__files">
          <h4>{t("agent.stageCards.files")}</h4>
          <ul>
            {(alone ? written : [...new Set([...written, ...artifacts.map(({ title }) => title)])]).map((file) => (
              <li key={file}>
                <FileText aria-hidden />
                <span>{file}</span>
              </li>
            ))}
            {alone ? <TaskArtifacts artifacts={artifacts} /> : null}
          </ul>
        </section>
      ) : null}
      {alone && !terminal ? <TaskStopButton onStopped={onAnswered} task={head} /> : null}
      {terminal && canReplay ? <TaskReplayButton taskId={head.taskId} /> : null}
    </article>
  );
}
