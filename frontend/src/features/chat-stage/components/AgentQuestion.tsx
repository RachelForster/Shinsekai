import { useState } from "react";

import { useInputAnswer } from "../../../entities/agent/useInputAnswer";
import { useI18n } from "../../../shared/i18n";
import type { AgentInputRequest } from "../../../shared/platform/agentTypes";
import { formatPlatformError } from "../../../shared/platform/errors";
import { Button } from "../../../shared/ui";
import { StageChoiceBox } from "./StageChoiceBox";

/** What the assistant asks the user, above the dialog. */
export function AgentQuestion({
  onAnswered,
  onLater,
  request,
  taskId,
  waiting,
}: {
  onAnswered: () => void;
  /** Puts the question aside; the task goes on waiting for the answer. */
  onLater: () => void;
  request: AgentInputRequest;
  taskId: string;
  /** Further questions behind this one. */
  waiting: number;
}) {
  const { t } = useI18n();
  const [answer, setAnswer] = useState("");
  const { expired, mutation, question } = useInputAnswer(taskId, request, onAnswered);
  const locked = expired || mutation.isPending || mutation.isSuccess;
  const choices: { label: string; value: unknown }[] =
    request.kind === "confirmation"
      ? [
          { label: t("agent.confirm"), value: true },
          { label: t("agent.deny"), value: false },
        ]
      : (request.options ?? []);
  return (
    <StageChoiceBox
      choices={choices}
      closeLabel={t("agent.ask.later")}
      disabled={locked}
      error={mutation.error ? formatPlatformError(mutation.error, t) : undefined}
      note={waiting ? t("agent.ask.more", { count: waiting }) : undefined}
      onChoose={(value) => mutation.mutate(value)}
      onClose={onLater}
      text={expired ? `${question}\n${t("agent.inputExpired")}` : question}
      title={t("agent.ask.title")}
    >
      {choices.length ? null : (
        <form
          className="agent-question__reply"
          onSubmit={(event) => {
            event.preventDefault();
            if (answer.trim() && !locked) mutation.mutate(answer);
          }}
        >
          <textarea
            aria-label={question}
            disabled={locked}
            onChange={(event) => setAnswer(event.target.value)}
            rows={2}
            value={answer}
          />
          <Button disabled={locked || !answer.trim()} loading={mutation.isPending} type="submit">
            {t("agent.reply")}
          </Button>
        </form>
      )}
    </StageChoiceBox>
  );
}

/** Where a task is shown: it waits for an answer, and the way back to a question put aside. */
export function AgentQuestionNote({ onAnswer }: { onAnswer?: () => void }) {
  const { t } = useI18n();
  return (
    <p className="agent-question-note">
      <span>{t(onAnswer ? "agent.ask.aside" : "agent.ask.above")}</span>
      {onAnswer ? <Button onClick={onAnswer}>{t("agent.ask.answer")}</Button> : null}
    </p>
  );
}
