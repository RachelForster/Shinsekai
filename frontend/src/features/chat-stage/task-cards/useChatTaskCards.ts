import { useCallback, useEffect, useRef, useState } from "react";

import { isTerminal, type AgentTranscript } from "../../../entities/agent/events";
import { agentApi, catchUpTranscript } from "../../../entities/agent/repository";
import type { AgentChatTaskList, AgentTask } from "../../../shared/platform/agentTypes";
import { platformErrorCode } from "../../../shared/platform/errors";

/** While a card's task runs or its events are still being read. */
export const ACTIVE_POLL_MS = 1000;
/** Only to notice a newly delegated task, soon enough to watch a short one. */
export const IDLE_POLL_MS = 3000;
/** Nobody sees the stage. */
export const HIDDEN_POLL_MS = 10_000;
/** The host has no agent runtime (Android, preview, or the runtime is stopped). */
export const UNAVAILABLE_POLL_MS = 60_000;
const FINISHED_WINDOW_MS = 12 * 60 * 60 * 1000;
const MAX_FINISHED_CARDS = 3;

export interface ChatTaskCard {
  rootTaskId: string;
  /** Every attempt, oldest first; a hand-off adds an attempt instead of a card. */
  attempts: AgentTask[];
  /** The attempt that holds the task now. */
  head: AgentTask;
  transcript?: AgentTranscript;
}

export interface ChatTaskCardsState {
  /** False until the host answered, and whenever it has no agent runtime. */
  available: boolean;
  cards: ChatTaskCard[];
  /** The running chat takes "say it again" requests for its finished tasks. */
  replay: boolean;
  refresh: () => void;
}

const byTime = (key: "createdAt" | "updatedAt") => (a: AgentTask, b: AgentTask) =>
  Date.parse(a[key]) - Date.parse(b[key]);

/**
 * One card per root task of the current chat. Tasks from any other chat, branch
 * or caller are dropped even if the host sent them. Running tasks come first in
 * the order they were asked for; then the finished ones, of which the stage keeps the latest few.
 */
export function chatTaskCards(list: AgentChatTaskList, now = Date.now(), everyFinished = false): ChatTaskCard[] {
  const scope = list.scope;
  if (!scope) return [];
  const roots = new Map<string, AgentTask[]>();
  for (const task of list.tasks) {
    const origin = task.origin;
    if (
      origin?.kind !== "roleplay" ||
      origin.conversationId !== scope.conversationId ||
      origin.branchId !== scope.branchId
    )
      continue;
    const root = task.rootTaskId || task.taskId;
    roots.set(root, [...(roots.get(root) ?? []), task]);
  }
  const cards = [...roots].map(([rootTaskId, tasks]) => {
    const attempts = [...tasks].sort(byTime("createdAt"));
    const head = [...attempts].reverse().find((task) => !task.escalatedTo) ?? attempts[attempts.length - 1];
    return { rootTaskId, attempts, head };
  });
  const active = cards.filter((card) => !isTerminal(card.head.status));
  const finished = cards
    .filter((card) => isTerminal(card.head.status))
    .sort((a, b) => byTime("updatedAt")(b.head, a.head));
  const kept = everyFinished
    ? finished
    : finished
        .filter((card) => now - Date.parse(card.head.updatedAt) <= FINISHED_WINDOW_MS)
        .slice(0, MAX_FINISHED_CARDS);
  return [...active.sort((a, b) => byTime("createdAt")(a.attempts[0], b.attempts[0])), ...kept];
}

const HIDDEN = { available: false, cards: [] as ChatTaskCard[], replay: false };

/**
 * Polls the host for the current chat's tasks. Fast only while a card's task is
 * active; slow when nothing moves; slower still when the host has no runtime.
 * With `watching` off it asks on only until the active tasks are done.
 */
export function useChatTaskCards({
  source = "listChatTasks",
  watching = true,
}: { source?: "listChatTasks" | "listTalkTasks"; watching?: boolean } = {}): ChatTaskCardsState {
  const [state, setState] = useState(HIDDEN);
  const kick = useRef<() => void>(() => undefined);
  const watched = useRef(watching);
  useEffect(() => {
    const back = watching && !watched.current;
    watched.current = watching;
    if (back) kick.current();
  }, [watching]);
  useEffect(() => {
    let disposed = false;
    let timer: number | undefined;
    let controller: AbortController | null = null;
    /** At the last answer some task was not done; a poll that fails says nothing about it. */
    let active = false;
    const transcripts = new Map<string, AgentTranscript>();
    const schedule = (delay: number) => {
      window.clearTimeout(timer);
      if (disposed || (!watched.current && !active)) return;
      const wait = document.visibilityState === "hidden" ? Math.max(delay, HIDDEN_POLL_MS) : delay;
      timer = window.setTimeout(() => void poll(), wait);
    };
    const poll = async () => {
      window.clearTimeout(timer);
      controller?.abort();
      const current = new AbortController();
      controller = current;
      let delay = IDLE_POLL_MS;
      try {
        const agent = agentApi();
        const listTasks = agent?.[source];
        if (typeof listTasks !== "function") {
          setState(HIDDEN);
          return;
        }
        const cards: ChatTaskCard[] = [];
        const list = await listTasks(current.signal);
        for (const card of chatTaskCards(list, Date.now(), source === "listTalkTasks")) {
          const id = card.head.taskId;
          const transcript = await catchUpTranscript(card.head, transcripts.get(id), current.signal);
          transcripts.set(id, transcript);
          cards.push({ ...card, transcript });
        }
        for (const id of [...transcripts.keys()])
          if (!cards.some((card) => card.head.taskId === id)) transcripts.delete(id);
        if (disposed || current.signal.aborted) return;
        setState({ available: true, cards, replay: list.replay === true });
        active = cards.some((card) => !isTerminal(card.head.status) || !card.transcript?.hydrated);
        if (active) delay = ACTIVE_POLL_MS;
      } catch (error) {
        if (disposed || current.signal.aborted) return;
        if (platformErrorCode(error) === "BACKEND_UNAVAILABLE") {
          setState(HIDDEN);
          delay = UNAVAILABLE_POLL_MS;
        }
      }
      schedule(delay);
    };
    kick.current = () => void poll();
    void poll();
    return () => {
      disposed = true;
      kick.current = () => undefined;
      controller?.abort();
      window.clearTimeout(timer);
    };
  }, [source]);
  const refresh = useCallback(() => kick.current(), []);
  return { ...state, refresh };
}
