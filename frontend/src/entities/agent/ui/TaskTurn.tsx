import type { ReactNode } from "react";
import { Bot, Square } from "lucide-react";

import { isTerminal, type AgentTranscript } from "../events";
import type { AgentArtifact, AgentTask } from "../../../shared/platform/agentTypes";
import { useI18n } from "../../../shared/i18n";
import type { MessageKey } from "../../../shared/i18n";
import { Button } from "../../../shared/ui";
import { AgentActivityLog } from "./AgentActivityLog";
import { InputPrompt } from "./InputPrompt";
import { MessageText } from "./MessageText";
import { TaskError } from "./TaskError";
import "./agent-ui.css";
import "./TaskTurn.css";

export function TaskTurn({
  task,
  transcript,
  onCancel,
  cancelling,
  onAnswered,
  onArtifact,
  enabled,
  userContent,
}: {
  task: AgentTask;
  transcript?: AgentTranscript;
  onCancel: () => void;
  cancelling: boolean;
  onAnswered: () => void;
  onArtifact: (artifact: AgentArtifact) => void;
  enabled: boolean;
  userContent?: ReactNode;
}) {
  const { t } = useI18n();
  const messages = transcript?.messages ?? [];
  return (
    <article className="agent-turn">
      <div className="agent-message agent-message--user">
        <span className="agent-message__role">{t("agent.you")}</span>
        {userContent ?? <MessageText text={task.input.text} />}
      </div>
      <div className="agent-message agent-message--assistant">
        <div className="agent-message__header">
          <span className="agent-message__role">
            <Bot aria-hidden />
            {t("nav.assistant")}
          </span>
          <span className={`agent-task-status agent-task-status--${task.status}`}>
            {t(`agent.status.${task.status}` as MessageKey)}
          </span>
        </div>
        <AgentActivityLog enabled={enabled} task={task} transcript={transcript} />
        {messages.map((message) => (
          <MessageText key={message.id} markdown text={message.text} />
        ))}
        {!messages.length && task.result?.summary ? <MessageText markdown text={task.result.summary} /> : null}
        {task.status === "waiting_input" && transcript?.input ? (
          <InputPrompt
            key={transcript.input.inputRequestId}
            onAnswered={onAnswered}
            request={transcript.input}
            taskId={task.taskId}
          />
        ) : null}
        {task.error ? <TaskError error={task.error} /> : null}
        {task.result?.warnings.map((warning, index) => (
          <p className="agent-warning" key={index}>
            {warning}
          </p>
        ))}
        {task.result?.effects.map((effect) => (
          <p className="agent-effect" key={effect.callId}>
            {effect.toolName}: {effect.state} {effect.description}
          </p>
        ))}
        {task.result?.artifacts.map((artifact) => (
          <Button key={artifact.artifactId} onClick={() => onArtifact(artifact)}>
            {artifact.title}
          </Button>
        ))}
        <div className="agent-message__footer">
          {transcript?.usage?.totalTokens != null ? (
            <small>{t("agent.tokens", { count: transcript.usage.totalTokens })}</small>
          ) : null}
          {!isTerminal(task.status) ? (
            <Button
              disabled={task.status === "cancelling"}
              icon={<Square aria-hidden />}
              loading={cancelling}
              onClick={onCancel}
              variant="ghost"
            >
              {t("agent.stop")}
            </Button>
          ) : null}
        </div>
      </div>
    </article>
  );
}
