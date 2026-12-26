import type { AgentPlatform } from "./agentTypes";

export function createAgentHttpPlatform(request: <T>(path: string, init?: RequestInit) => Promise<T>): AgentPlatform {
  const post = <T>(path: string, body: unknown = {}) =>
    request<T>(`/api/agent${path}`, { method: "POST", body: JSON.stringify(body) });
  const id = encodeURIComponent;
  return {
    describeImage: (imageBase64, prompt) =>
      request("/api/ai/vision/describe", {
        method: "POST",
        body: JSON.stringify({ imageBase64, prompt }),
      }),
    executorSettings: (body) => (body ? post("/executor-settings", body) : request("/api/agent/executor-settings")),
    runtime: (signal) => request("/api/agent/runtime", { signal }),
    start: () => post("/runtime/start"),
    resumeQueue: () => post("/queue/resume"),
    setApprovalLevel: (level, confirmed) => post("/approval-level", confirmed ? { level, confirmed } : { level }),
    listSubscriptions: (signal) => request("/api/agent/subscriptions", { signal }),
    refreshSubscriptions: (kind = "all") => post("/subscriptions/refresh", { kind }),
    signInSubscription: (kind) => post("/subscriptions/sign-in", { kind }),
    signOutSubscription: (kind) => post("/subscriptions/sign-out", { kind }),
    listBackends: () => request("/api/agent/backends"),
    listSessions: (cursor, signal) =>
      request(`/api/agent/sessions?limit=1000${cursor ? `&cursor=${id(cursor)}` : ""}`, { signal }),
    createSession: () => post("/sessions"),
    closeSession: async (sessionId) => {
      await post(`/sessions/${id(sessionId)}/close`);
    },
    listTasks: (sessionId, cursor, signal) =>
      request(`/api/agent/tasks?sessionId=${id(sessionId)}&limit=1000${cursor ? `&cursor=${id(cursor)}` : ""}`, {
        signal,
      }),
    submitTask: (sessionId, input) => post(`/sessions/${id(sessionId)}/tasks`, input),
    listChatTasks: (signal) => request("/api/agent/chat/tasks", { signal }),
    replayChatTask: (taskId) => post(`/chat/tasks/${id(taskId)}/replay`),
    talkToCharacter: (input) => post("/character-talk", input),
    tellTalkResult: (taskId) => post("/character-talk/result", { taskId }),
    leaveTalk: () => post("/character-talk/leave"),
    listTalkTasks: (signal) => request("/api/agent/character-talk/tasks", { signal }),
    getTask: (taskId) => request(`/api/agent/tasks/${id(taskId)}`),
    readEvents: (taskId, afterSeq, signal) =>
      request(`/api/agent/tasks/${id(taskId)}/events?afterSeq=${afterSeq}&limit=1000`, { signal }),
    cancelTask: (taskId) => post(`/tasks/${id(taskId)}/cancel`),
    respondInput: (taskId, input) => post(`/tasks/${id(taskId)}/input`, input),
    readArtifact: (artifactId, revision) => request(`/api/agent/artifacts/${id(artifactId)}?revision=${id(revision)}`),
  };
}
