import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, ListChecks } from "lucide-react";

import { isTerminal } from "../../../entities/agent/events";
import { useAgentRuntime } from "../../../entities/agent/useAgentRuntime";
import { useApprovalLevel } from "../../../entities/agent/useApprovalLevel";
import { useI18n } from "../../../shared/i18n";
import { AgentQuestion } from "../components/AgentQuestion";
import { AgentRuntimeNotices, needsUser } from "../components/AgentRuntimeNotices";
import { AgentWorkWindow } from "../components/AgentWorkWindow";
import { ApprovalLevelChip, FullAccessWarning } from "../components/ApprovalLevelChip";
import { TaskCard } from "./TaskCard";
import type { AgentWorkWindowState } from "../hooks/useAgentWorkWindow";
import { IDLE_POLL_MS, useChatTaskCards, type ChatTaskCardsState } from "./useChatTaskCards";
import { useDismissedTaskCards } from "./useDismissedTaskCards";
import "./TaskCardLayer.css";

const WATCHING_POLL_MS = 2000;

// Request IDs belong to a task. Two executors can ask the same numbered question.
function questionKey(taskId: string, inputRequestId: string) {
  return JSON.stringify([taskId, inputRequestId]);
}

/**
 * Cards for the tasks this chat delegated, and the window that shows the assistant
 * at work. No card renders without an agent runtime (Android, preview) or without a
 * task, except the one that says the assistant waits for the user before it takes
 * any. Questions stand above the dialog, whatever the cards and the window show, and
 * the permission level sits at the dialog's corner.
 */
export function TaskCardLayer(props: TaskCardLayerProps) {
  const tasks = useChatTaskCards();
  return tasks.available || props.work?.isOpen ? <AssistantOnStage {...props} tasks={tasks} /> : null;
}

interface TaskCardLayerProps {
  /** The small stage shows one thing at a time, and the window neither opens by itself nor moves. */
  phoneLayout?: boolean;
  work?: AgentWorkWindowState;
}

function AssistantOnStage({ phoneLayout = false, tasks, work }: TaskCardLayerProps & { tasks: ChatTaskCardsState }) {
  const { t } = useI18n();
  const { available, cards, replay, refresh } = tasks;
  const { dismissed, dismiss } = useDismissedTaskCards();
  const [collapsed, setCollapsed] = useState(false);
  const [chosen, setChosen] = useState("");
  const [aside, setAside] = useState<readonly string[]>([]);
  const watched = useRef(new Set<string>());
  const windowOpen = work?.isOpen === true;
  const runtime = useAgentRuntime({
    enabled: !!work,
    interval: windowOpen ? WATCHING_POLL_MS : IDLE_POLL_MS,
  });
  const approval = useApprovalLevel(runtime);
  const kept = cards.filter((card) => !dismissed.has(card.head.taskId));
  const selected = kept.find((card) => card.rootTaskId === chosen) ?? kept[0];
  const busy = !!selected && selected.rootTaskId === chosen && !isTerminal(selected.head.status);
  const started = kept.find((card) => !isTerminal(card.head.status) && !watched.current.has(card.rootTaskId));
  useEffect(() => {
    if (!started) return;
    watched.current.add(started.rootTaskId);
    if (!busy) setChosen(started.rootTaskId);
    if (!phoneLayout) work?.show();
  }, [busy, phoneLayout, started, work]);

  const questions = cards.flatMap(({ head, transcript }) =>
    !isTerminal(head.status) && transcript?.input ? [{ request: transcript.input, taskId: head.taskId }] : [],
  );
  const open = questions.filter(({ taskId, request }) => !aside.includes(questionKey(taskId, request.inputRequestId)));
  const asked = open[0];
  /** For a question the user put aside: the way to bring it back. */
  const answerLater = ({ head, transcript }: (typeof cards)[number]) => {
    const id = transcript?.input && questionKey(head.taskId, transcript.input.inputRequestId);
    return id && aside.includes(id) ? () => setAside((ids) => ids.filter((value) => value !== id)) : undefined;
  };
  // One box at a time: the warning answers what the user just did, the question waits behind it.
  const box = approval.warning ? (
    <FullAccessWarning approval={approval} />
  ) : asked ? (
    <AgentQuestion
      key={questionKey(asked.taskId, asked.request.inputRequestId)}
      onAnswered={refresh}
      onLater={() => setAside((ids) => [...ids, questionKey(asked.taskId, asked.request.inputRequestId)])}
      request={asked.request}
      taskId={asked.taskId}
      waiting={open.length - 1}
    />
  ) : null;
  const level = <ApprovalLevelChip approval={approval} />;
  if (phoneLayout && box) {
    return (
      <>
        {box}
        {level}
      </>
    );
  }

  const agentWindow =
    work && windowOpen ? (
      <AgentWorkWindow
        cards={kept}
        draggable={!phoneLayout}
        onAnswer={selected && answerLater(selected)}
        onChanged={refresh}
        onClose={work.close}
        onSelect={setChosen}
        runtime={runtime}
        selected={selected}
      />
    ) : null;
  // The window takes the cards' place.
  const shown = windowOpen ? [] : kept;
  const blocked = !windowOpen && needsUser(runtime);
  const stack = available && (shown.length > 0 || blocked) && (
    <aside
      aria-label={t("agent.stageCards.region")}
      className="task-card-layer"
      data-chat-stage-hitbox="true"
      data-open={collapsed ? "false" : "true"}
    >
      {blocked ? (
        <div className="task-card" data-status="waiting_input">
          <AgentRuntimeNotices runtime={runtime} />
        </div>
      ) : null}
      {shown.length ? (
        <button
          aria-expanded={!collapsed}
          aria-label={t(collapsed ? "agent.stageCards.expand" : "agent.stageCards.collapse")}
          className="task-card-layer__toggle"
          onClick={() => setCollapsed(!collapsed)}
          type="button"
        >
          <ListChecks aria-hidden />
          <span>{t("agent.stageCards.heading", { count: shown.length })}</span>
          {collapsed ? <ChevronDown aria-hidden /> : <ChevronUp aria-hidden />}
        </button>
      ) : null}
      {!collapsed && shown.length ? (
        <div className="task-card-layer__list">
          {shown.map((card) => (
            <TaskCard
              canReplay={replay}
              card={card}
              key={card.rootTaskId}
              onAnswer={answerLater(card)}
              onAnswered={refresh}
              onDismiss={() => dismiss(card.head.taskId)}
              onWatch={
                work
                  ? () => {
                      setChosen(card.rootTaskId);
                      work.open();
                    }
                  : undefined
              }
            />
          ))}
        </div>
      ) : null}
    </aside>
  );
  return (
    <>
      {stack}
      {agentWindow}
      {box}
      {level}
    </>
  );
}
