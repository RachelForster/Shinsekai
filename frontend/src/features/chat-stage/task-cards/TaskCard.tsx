import { useId, useState } from "react";
import { ChevronDown, ChevronUp, Eye, FileText, X } from "lucide-react";

import { currentActivity, describeActivity } from "../../../entities/agent/activityLabels";
import { isTerminal, type AgentTranscript } from "../../../entities/agent/events";
import { InputPrompt } from "../../../entities/agent/ui/InputPrompt";
import { MessageText } from "../../../entities/agent/ui/MessageText";
import { TaskError } from "../../../entities/agent/ui/TaskError";
import { WorkPlan } from "../../../entities/agent/ui/WorkPlan";
import { useI18n, type MessageKey } from "../../../shared/i18n";
import type { AgentTask, AgentTaskStatus } from "../../../shared/platform/agentTypes";
import { AgentQuestionNote } from "../components/AgentQuestion";
import type { ChatTaskCard } from "./useChatTaskCards";
import { TaskReplayButton } from "./TaskReplayButton";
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

function outputFiles(task: AgentTask): string[] {
  const written = (task.result?.effects ?? [])
    .filter((effect) => effect.state === "applied" && effect.resourceRef)
    .map((effect) => effect.resourceRef as string);
  const artifacts = (task.result?.artifacts ?? []).map((artifact) => artifact.title);
  return [...new Set([...written, ...artifacts])];
}

export function TaskCard({
  card,
  canReplay = false,
  onAnswer,
  onAnswered,
  onDismiss,
  onWatch,
}: {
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
  const { attempts, head, transcript } = card;
  const terminal = isTerminal(head.status);
  const activity = head.status === "running" ? currentActivity(transcript?.activities ?? []) : undefined;
  const described = activity ? describeActivity(activity, t) : null;
  const input = terminal ? null : (transcript?.input ?? null);
  const expiredInput = terminal || input ? null : (transcript?.expiredInput ?? null);
  const result = resultText(head, transcript);
  const foldable = result.length > FOLDED_RESULT_CHARS || result.split("\n").length > FOLDED_RESULT_LINES;
  const files = outputFiles(head);
  return (
    <article aria-labelledby={`${id}-title`} className="task-card" data-status={head.status}>
      <header className="task-card__header">
        <span className="task-card__status">{t(statusKey(head.status))}</span>
        {expiredInput ? <span className="task-card__expired">{t("agent.stageCards.expired")}</span> : null}
        {onWatch ? (
          <button className="task-card__watch" onClick={onWatch} type="button">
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
      {terminal || !transcript ? null : <WorkPlan plan={transcript.plan} status={head.status} />}
      {described ? (
        <p className="task-card__activity">
          <strong>{described.label}</strong>
          {described.target ? <span>{described.target}</span> : null}
        </p>
      ) : null}
      {input ? <AgentQuestionNote onAnswer={onAnswer} /> : null}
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
      {files.length ? (
        <section aria-label={t("agent.stageCards.files")} className="task-card__files">
          <h4>{t("agent.stageCards.files")}</h4>
          <ul>
            {files.map((file) => (
              <li key={file}>
                <FileText aria-hidden />
                <span>{file}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {terminal && canReplay ? <TaskReplayButton taskId={head.taskId} /> : null}
    </article>
  );
}
