import { useMutation } from "@tanstack/react-query";

import type { AgentInputRequest } from "../../shared/platform/agentTypes";
import { isMessageKey, useI18n } from "../../shared/i18n";
import { agentApi } from "./repository";

/** A task's question in the user's language, whether it is still open, and the way to answer it. */
export function useInputAnswer(taskId: string, request: AgentInputRequest, onAnswered: () => void) {
  const { t } = useI18n();
  const expired = !!request.expiresAt && new Date(request.expiresAt).getTime() <= Date.now();
  const question =
    request.messageKey && isMessageKey(request.messageKey)
      ? t(request.messageKey, request.messageParams ?? {})
      : request.question;
  const mutation = useMutation({
    mutationFn: (value: unknown) => agentApi().respondInput(taskId, { inputRequestId: request.inputRequestId, value }),
    onSuccess: onAnswered,
  });
  return { expired, mutation, question };
}
