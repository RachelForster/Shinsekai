import { getPlatform } from "../../shared/platform/platform";
import type { AgentSession, AgentTask } from "../../shared/platform/agentTypes";
import { emptyTranscript, isTerminal, mergeAgentEvents, type AgentTranscript } from "./events";

export const agentQueryKey = ["agent"] as const;
export const agentApi = () => getPlatform().agent;

export async function listAgentSessions(signal?: AbortSignal): Promise<AgentSession[]> {
  const sessions: AgentSession[] = [];
  let cursor: string | undefined;
  do {
    const page = await agentApi().listSessions(cursor, signal);
    sessions.push(...page.sessions);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return sessions;
}

export async function listAgentTasks(sessionId: string, signal?: AbortSignal): Promise<AgentTask[]> {
  const tasks: AgentTask[] = [];
  let cursor: string | undefined;
  do {
    const page = await agentApi().listTasks(sessionId, cursor, signal);
    tasks.push(...page.tasks);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return tasks;
}

/**
 * Reads a task's new events, at most four pages per call. A transcript counts as
 * hydrated once it caught up with a finished task; until then every call reads on.
 */
export async function catchUpTranscript(
  task: AgentTask,
  previous: AgentTranscript | undefined,
  signal?: AbortSignal,
): Promise<AgentTranscript> {
  let value = previous ?? emptyTranscript(task.taskId);
  if (value.hydrated && value.status === task.status) return value;
  for (let page = 0; page < 4; page += 1) {
    const cursor = value.nextSeq;
    value = mergeAgentEvents(value, await agentApi().readEvents(task.taskId, cursor, signal));
    if (value.nextSeq === cursor) return { ...value, hydrated: isTerminal(task.status), status: task.status };
  }
  return value;
}
