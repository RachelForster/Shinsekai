import { useEffect, useId, useRef } from "react";
import { useMutation } from "@tanstack/react-query";
import { Bot, Square, X } from "lucide-react";

import { isTerminal } from "../../../entities/agent/events";
import { agentApi } from "../../../entities/agent/repository";
import { TaskError } from "../../../entities/agent/ui/TaskError";
import { WorkLog } from "../../../entities/agent/ui/WorkLog";
import { WorkPlan } from "../../../entities/agent/ui/WorkPlan";
import type { AgentRuntimeControls } from "../../../entities/agent/useAgentRuntime";
import { useI18n, type MessageKey } from "../../../shared/i18n";
import { formatPlatformError } from "../../../shared/platform/errors";
import { Button } from "../../../shared/ui";
import type { ChatTaskCard } from "../task-cards/useChatTaskCards";
import { useFloatingPanelDrag } from "../hooks/useFloatingPanelDrag";
import { AgentQuestionNote } from "./AgentQuestion";
import { AgentRuntimeNotices } from "./AgentRuntimeNotices";
import { AssistantQuotas } from "./AssistantQuotas";
import "./AgentWorkWindow.css";

/** Scrolled up by more than this, the reader is looking at something and the log stays put. */
const FOLLOW_DISTANCE = 60;

function WorkingTask({
  card,
  onAnswer,
  onChanged,
}: {
  card: ChatTaskCard;
  onAnswer?: () => void;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const { head, transcript } = card;
  const terminal = isTerminal(head.status);
  const asks = !terminal && !!transcript?.input;
  const stop = useMutation({
    mutationFn: () => agentApi().cancelTask(head.taskId),
    onSettled: onChanged,
  });
  useEffect(() => {
    if (follow.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [transcript?.nextSeq, asks]);
  const error = stop.error;
  return (
    <>
      <div className="agent-work__goal">
        <span data-status={head.status}>{t(`agent.status.${head.status}` as MessageKey)}</span>
        <p>{head.input.text}</p>
        {terminal ? null : (
          <Button
            className="agent-work__stop"
            disabled={head.status === "cancelling"}
            icon={<Square aria-hidden />}
            loading={stop.isPending}
            onClick={() => stop.mutate()}
          >
            {t("agent.stop")}
          </Button>
        )}
      </div>
      {transcript?.plan.length ? (
        <div className="agent-work__plan">
          <WorkPlan plan={transcript.plan} status={head.status} />
        </div>
      ) : null}
      <div
        className="agent-work__log"
        onScroll={({ currentTarget: log }) => {
          follow.current = log.scrollHeight - log.scrollTop - log.clientHeight < FOLLOW_DISTANCE;
        }}
        ref={scroll}
        tabIndex={0}
      >
        {transcript?.timeline.length ? (
          <WorkLog status={head.status} transcript={transcript} />
        ) : (
          <p className="agent-work__empty">{t("agent.work.waiting")}</p>
        )}
        {head.error ? <TaskError error={head.error} /> : null}
      </div>
      {asks ? <AgentQuestionNote onAnswer={onAnswer} /> : null}
      {error ? (
        <p className="agent-error" role="alert">
          {formatPlatformError(error, t)}
        </p>
      ) : null}
    </>
  );
}

/**
 * The assistant at work, on the stage: its step list, its thinking and its actions as they happen, and
 * how much it may do without asking. Its questions stand above the dialog instead (AgentQuestion),
 * so the window can be closed at any time. It never takes the focus, so typing in the chat goes on.
 */
export function AgentWorkWindow({
  cards,
  draggable,
  onAnswer,
  onChanged,
  onClose,
  onSelect,
  runtime,
  selected,
}: {
  cards: readonly ChatTaskCard[];
  draggable: boolean;
  /** Brings back the shown task's question, when the user put it aside. */
  onAnswer?: () => void;
  onChanged: () => void;
  onClose: () => void;
  onSelect: (rootTaskId: string) => void;
  runtime: AgentRuntimeControls;
  selected?: ChatTaskCard;
}) {
  const { t } = useI18n();
  const id = useId();
  const panel = useRef<HTMLElement>(null);
  const drag = useFloatingPanelDrag(panel, draggable);
  const { loadError, snapshot } = runtime;
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="agent-work"
      data-chat-stage-hitbox="true"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onClose();
      }}
      ref={panel}
      style={{ translate: `${drag.offset.x}px ${drag.offset.y}px` }}
    >
      <header className="agent-work__header" data-draggable={draggable} {...drag.handleProps}>
        <Bot aria-hidden />
        <h2 id={`${id}-title`}>{t("agent.work.title")}</h2>
        <button aria-label={t("agent.work.close")} className="agent-work__close" onClick={onClose} type="button">
          <X aria-hidden />
        </button>
      </header>
      {cards.length > 1 ? (
        <div aria-label={t("agent.work.tasks")} className="agent-work__tasks" role="group">
          {cards.map((card) => (
            <button
              aria-pressed={card.rootTaskId === selected?.rootTaskId}
              key={card.rootTaskId}
              onClick={() => onSelect(card.rootTaskId)}
              title={card.head.input.text}
              type="button"
            >
              {card.head.input.text}
            </button>
          ))}
        </div>
      ) : null}
      {selected ? (
        <WorkingTask card={selected} key={selected.rootTaskId} onAnswer={onAnswer} onChanged={onChanged} />
      ) : (
        <p className="agent-work__empty">{t("agent.work.empty")}</p>
      )}
      <footer className="agent-work__controls">
        <AgentRuntimeNotices runtime={runtime} />
        {snapshot?.error ? <TaskError error={snapshot.error} /> : null}
        {loadError ? <p className="agent-error">{t("agent.loadFailed")}</p> : null}
        {snapshot?.approvalLevel ? (
          <small>{t("agent.level.current", { level: t(`agent.level.${snapshot.approvalLevel}` as MessageKey) })}</small>
        ) : null}
        <AssistantQuotas />
      </footer>
    </section>
  );
}
