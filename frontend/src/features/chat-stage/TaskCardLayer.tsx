import { useState } from "react";
import { ChevronDown, ChevronUp, ListChecks } from "lucide-react";

import { isTerminal } from "../../entities/agent/events";
import { useI18n } from "../../shared/i18n";
import { TaskCard } from "./components/TaskCard";
import { useChatTaskCards } from "./hooks/useChatTaskCards";
import { useDismissedTaskCards } from "./hooks/useDismissedTaskCards";
import "./TaskCardLayer.css";

/**
 * Cards for the tasks this chat delegated. Nothing renders without an agent
 * runtime (Android, preview) or without a task. A pending question keeps the
 * stack open, so its buttons cannot be folded away.
 */
export function TaskCardLayer() {
  const { t } = useI18n();
  const { available, cards, replay, refresh } = useChatTaskCards();
  const { dismissed, dismiss } = useDismissedTaskCards();
  const [collapsed, setCollapsed] = useState(false);
  const shown = cards.filter((card) => !dismissed.has(card.head.taskId));
  if (!available || !shown.length) return null;
  const awaitingAnswer = shown.some((card) => !isTerminal(card.head.status) && card.transcript?.input);
  const open = awaitingAnswer || !collapsed;
  return (
    <aside
      aria-label={t("agent.stageCards.region")}
      className="task-card-layer"
      data-chat-stage-hitbox="true"
      data-open={open ? "true" : "false"}
    >
      <button
        aria-expanded={open}
        aria-label={t(open ? "agent.stageCards.collapse" : "agent.stageCards.expand")}
        className="task-card-layer__toggle"
        disabled={awaitingAnswer}
        onClick={() => setCollapsed(open)}
        type="button"
      >
        <ListChecks aria-hidden />
        <span>{t("agent.stageCards.heading", { count: shown.length })}</span>
        {open ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
      </button>
      {open ? (
        <div className="task-card-layer__list">
          {shown.map((card) => (
            <TaskCard
              canReplay={replay}
              card={card}
              key={card.rootTaskId}
              onAnswered={refresh}
              onDismiss={() => dismiss(card.head.taskId)}
            />
          ))}
        </div>
      ) : null}
    </aside>
  );
}
