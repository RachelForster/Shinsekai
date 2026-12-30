import type { Subscription } from "../../modules/subscription-usage";

export type AgentTaskStatus =
  | "queued"
  | "running"
  | "waiting_input"
  | "cancelling"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "interrupted";
export interface AgentError {
  code: string;
  message: string;
  retryable?: boolean;
  details?: Record<string, unknown>;
}
export interface AgentSession {
  sessionId: string;
  executorId?: string;
  executorRef?: string;
  projectDir?: string;
  projectIdentity?: string;
  executorModel?: string;
  reasoningEffort?: string;
  backendId: string;
  backendVersion: string;
  profileId: string;
  modelRef: string;
  systemPolicyRef: string;
  skillRefs: string[];
  createdAt: string;
}
export interface AgentArtifact {
  artifactId: string;
  title: string;
  kind: string;
  mimeType: string;
  size: number;
  revision: string;
}
export interface AgentResult {
  summary: string;
  data?: unknown;
  artifacts: AgentArtifact[];
  effects: Array<{
    callId: string;
    toolName: string;
    state: string;
    description: string;
    /** What the effect touched, e.g. the path of a written file. */
    resourceRef?: string | null;
  }>;
  warnings: string[];
}
/** Who asked for a task; role chats name their conversation and branch. */
export interface AgentOrigin {
  kind: "user" | "roleplay" | "plugin";
  callerId: string;
  conversationId?: string | null;
  branchId?: string | null;
  chatInstanceId?: string | null;
  sourceTurnId?: string | null;
  contextEpoch?: number | null;
}
export interface AgentTask {
  taskId: string;
  sessionId: string;
  requestId: string;
  input: { text: string };
  status: AgentTaskStatus;
  createdAt: string;
  updatedAt: string;
  result: AgentResult | null;
  error: AgentError | null;
  /** Set on a task that continues an escalated attempt. */
  parentTaskId?: string | null;
  /** An explicit follow-up has a new consent scope and keeps the native session. */
  continueFrom?: string;
  rootTaskId?: string | null;
  /** Set on an attempt that handed its work to a successor task. */
  escalatedTo?: string | null;
  origin?: AgentOrigin;
}
/** The tasks the current role chat delegated; `scope` is null while no chat runs. */
export interface AgentChatTaskList {
  scope: { conversationId: string; branchId: string } | null;
  tasks: AgentTask[];
  /** The running chat can tell a finished task's result again (`replayChatTask`). */
  replay?: boolean;
}
export interface AgentInputRequest {
  inputRequestId: string;
  kind: "question" | "confirmation";
  question: string;
  options: Array<{ value: string; label: string }>;
  expiresAt: string | null;
  /** Host-issued prompts carry a dictionary key; `question` is the English fallback. */
  messageKey?: string | null;
  messageParams?: Record<string, string>;
}
export interface AgentUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
}
export interface AgentActivity {
  activityId: string;
  kind: "runtime" | "model" | "tool";
  name: string;
  status: "running" | "succeeded" | "failed";
  target: string;
}
export interface AgentEvent {
  taskId: string;
  eventSeq: number;
  schemaVersion: number;
  timestamp: string;
  type: string;
  payload: Record<string, unknown>;
}
export interface AgentEventPage {
  taskId: string;
  events: AgentEvent[];
  nextSeq: number;
}
/**
 * How much the assistant may do without asking: ``manual`` only reads, ``auto`` lets the fast model
 * judge what is not clearly safe, ``full`` never asks.
 */
export type AgentApprovalLevel = "manual" | "auto" | "full";
export interface AgentExecutorState {
  id: string;
  name: string;
  adapter: boolean;
  enabled: boolean;
  installation: "deferred" | "preparing" | "verified" | "unavailable" | "installed" | "missing" | "unknown";
  executable?: string | null;
  checkedAt?: string | null;
  authSource: "model_config" | "program";
  authentication: "unknown" | "required";
  lastObserved?: "succeeded" | "auth_required" | null;
  lastObservedAt?: string | null;
  appTools: boolean;
  nativePermissionScope: string | null;
  capabilities: AgentBackendDescriptor["capabilities"] | null;
  configured?: boolean;
  error?: AgentError | null;
}
export interface AgentRuntimeSnapshot {
  preview?: boolean;
  status: "idle" | "preparing" | "ready" | "error" | "stopped";
  phase: string;
  progress: number;
  backendId: string;
  modelRef: string | null;
  configurationChanged: boolean;
  queuePaused: boolean;
  queueNeedsBuiltin?: boolean;
  executors?: AgentExecutorState[];
  /** Missing on an older host. */
  approvalLevel?: AgentApprovalLevel;
  error: AgentError | null;
}
export interface AgentBackendDescriptor {
  backendId: string;
  executorId?: string | null;
  version: string;
  availability: string;
  unavailableReason: string;
  capabilities: Record<string, boolean | string | string[] | null>;
}
export interface ExecutorProfile {
  model: string;
  effort: string;
}
export interface ExecutorPreferences {
  primary: string;
  defaults: Record<string, ExecutorProfile>;
}
export interface ExecutorSettings {
  settings: ExecutorPreferences;
  revision: string;
  busy: string[];
  catalogs: Record<
    string,
    {
      version: string;
      login: string;
      plan: string;
      checked: number;
      models: Array<{ id: string; name: string; efforts: Record<string, string>; variants: Record<string, string> }>;
    }
  >;
}
/** Plans and quotas of the command-line assistants on the computer that runs the bridge. */
export interface AgentSubscriptions {
  subscriptions: Subscription[];
}

export interface AgentPlatform {
  executorSettings?: (
    request?: { refresh: true } | { settings: ExecutorPreferences; revision: string },
  ) => Promise<ExecutorSettings | { error: string }>;
  describeImage?: (imageBase64: string, prompt: string) => Promise<{ description: string }>;
  runtime: (signal?: AbortSignal) => Promise<AgentRuntimeSnapshot>;
  start: () => Promise<AgentRuntimeSnapshot>;
  resumeQueue: () => Promise<AgentRuntimeSnapshot>;
  /** The host takes ``full`` only with ``confirmed``: the user accepted its warning. */
  setApprovalLevel: (level: AgentApprovalLevel, confirmed?: boolean) => Promise<AgentRuntimeSnapshot>;
  listSubscriptions: (signal?: AbortSignal) => Promise<AgentSubscriptions>;
  /** Asks one program again, or all of them; the answer does not wait for it. */
  refreshSubscriptions: (kind?: string) => Promise<AgentSubscriptions>;
  /** Opens the program's own sign-in on the screen of the computer that runs the bridge. */
  signInSubscription: (kind: string) => Promise<AgentSubscriptions>;
  signOutSubscription: (kind: string) => Promise<AgentSubscriptions>;
  listBackends: () => Promise<{ backends: AgentBackendDescriptor[] }>;
  listSessions: (
    cursor?: string,
    signal?: AbortSignal,
  ) => Promise<{ sessions: AgentSession[]; nextCursor: string | null }>;
  createSession: () => Promise<AgentSession>;
  closeSession: (sessionId: string) => Promise<void>;
  listTasks: (
    sessionId: string,
    cursor?: string,
    signal?: AbortSignal,
  ) => Promise<{ tasks: AgentTask[]; nextCursor: string | null }>;
  submitTask: (
    sessionId: string,
    input: { requestId: string; text: string },
  ) => Promise<{ taskId: string; status: AgentTaskStatus }>;
  getTask: (taskId: string) => Promise<AgentTask>;
  /** Read-only list for the chat stage's task cards. */
  listChatTasks: (signal?: AbortSignal) => Promise<AgentChatTaskList>;
  /** The user asks the running chat's character to tell this finished task's result again. */
  replayChatTask: (taskId: string) => Promise<{ accepted: boolean }>;
  /** One line to the small window's character; `fresh` starts a new conversation. Empty when it only handed over. */
  talkToCharacter: (input: { name: string; text: string; typed: string; fresh: boolean }) => Promise<{ reply: string }>;
  /** The character tells how this finished job of the small window went, once. */
  tellTalkResult: (taskId: string) => Promise<{ reply: string }>;
  /** Ends the small window's conversation: an answer on its way is dropped and its jobs stop. */
  leaveTalk: () => Promise<unknown>;
  /** `listChatTasks` for the small window's conversation. */
  listTalkTasks: (signal?: AbortSignal) => Promise<AgentChatTaskList>;
  readEvents: (taskId: string, afterSeq: number, signal?: AbortSignal) => Promise<AgentEventPage>;
  cancelTask: (taskId: string) => Promise<{ task: AgentTask; accepted: boolean }>;
  respondInput: (taskId: string, input: { inputRequestId: string; value: unknown }) => Promise<AgentTask>;
  readArtifact: (
    artifactId: string,
    revision: string,
  ) => Promise<{ artifact: AgentArtifact; text: string | null; downloadRef: string | null }>;
}
