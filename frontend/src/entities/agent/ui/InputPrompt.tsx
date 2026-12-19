import { useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { agentApi } from "../repository";
import type { AgentInputRequest } from "../../../shared/platform/agentTypes";
import { isMessageKey, useI18n } from "../../../shared/i18n";
import { Button } from "../../../shared/ui";
import "./agent-ui.css";
import "./InputPrompt.css";

export function InputPrompt({
  taskId,
  request,
  onAnswered,
  expired: expiredByHost = false,
}: {
  taskId: string;
  request: AgentInputRequest;
  onAnswered: () => void;
  /** Set once the host reported `input.expired`, even if the local clock disagrees. */
  expired?: boolean;
}) {
  const { t } = useI18n();
  const [answer, setAnswer] = useState("");
  const expired = expiredByHost || (!!request.expiresAt && new Date(request.expiresAt).getTime() <= Date.now());
  const question =
    request.messageKey && isMessageKey(request.messageKey)
      ? t(request.messageKey, request.messageParams ?? {})
      : request.question;
  const mutation = useMutation({
    mutationFn: (value: unknown) => agentApi().respondInput(taskId, { inputRequestId: request.inputRequestId, value }),
    onSuccess: onAnswered,
  });
  return (
    <section className="agent-input-prompt" aria-label={t("agent.inputNeeded")}>
      <p className="agent-input-prompt__question">{question}</p>
      {request.kind === "confirmation" ? (
        <div className="agent-actions">
          <Button disabled={expired || mutation.isPending} onClick={() => mutation.mutate(true)} variant="primary">
            {t("agent.confirm")}
          </Button>
          <Button disabled={expired || mutation.isPending} onClick={() => mutation.mutate(false)}>
            {t("agent.deny")}
          </Button>
        </div>
      ) : request.options?.length ? (
        <div className="agent-actions">
          {request.options.map((option) => (
            <Button
              disabled={expired || mutation.isPending}
              key={option.value}
              onClick={() => mutation.mutate(option.value)}
            >
              {option.label}
            </Button>
          ))}
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (answer.trim()) mutation.mutate(answer);
          }}
        >
          <textarea
            aria-label={question}
            disabled={expired || mutation.isPending}
            onChange={(event) => setAnswer(event.target.value)}
            rows={2}
            value={answer}
          />
          <Button disabled={expired || !answer.trim()} loading={mutation.isPending} type="submit">
            {t("agent.reply")}
          </Button>
        </form>
      )}
      {expired ? <p>{t("agent.inputExpired")}</p> : null}
      {mutation.error ? (
        <p className="agent-error" role="alert">
          {mutation.error.message}
        </p>
      ) : null}
    </section>
  );
}
