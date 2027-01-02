import { afterEach, describe, expect, it, vi } from "vitest";
import { createAgentPreviewPlatform } from "../../../shared/platform/agentPreviewPlatform";
import { createHttpPlatform } from "../../../shared/platform/httpPlatform";

afterEach(() => vi.unstubAllGlobals());

describe("Agent HTTP transport", () => {
  it("sends images only to the authenticated vision route", async () => {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ description: "E42" }) }));
    vi.stubGlobal("fetch", fetch);
    const platform = createHttpPlatform("http://127.0.0.1:8787", "test-token");
    await expect(platform.agent.describeImage?.("data:image/png;base64,abc", "read")).resolves.toEqual({
      description: "E42",
    });
    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:8787/api/ai/vision/describe",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "X-Shinsekai-Bridge-Token": "test-token" }),
        body: JSON.stringify({ imageBase64: "data:image/png;base64,abc", prompt: "read" }),
      }),
    );
  });
  it("uses the existing authenticated transport and sends only the message contract", async () => {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ taskId: "task", status: "queued" }) }));
    vi.stubGlobal("fetch", fetch);
    const platform = createHttpPlatform("http://127.0.0.1:8787", "private-bridge-token");
    await platform.agent.submitTask("session/id", { requestId: "request", text: "hello" });
    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:8787/api/agent/sessions/session%2Fid/tasks",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "X-Shinsekai-Bridge-Token": "private-bridge-token" }),
        body: JSON.stringify({ requestId: "request", text: "hello" }),
      }),
    );
    const signal = new AbortController().signal;
    await platform.agent.readEvents("task", 42, signal);
    expect(fetch).toHaveBeenLastCalledWith(
      "http://127.0.0.1:8787/api/agent/tasks/task/events?afterSeq=42&limit=1000",
      expect.objectContaining({
        signal,
        headers: expect.objectContaining({ "X-Shinsekai-Bridge-Token": "private-bridge-token" }),
      }),
    );
  });

  it("reads the current chat's task cards from the read-only route", async () => {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ scope: null, tasks: [] }) }));
    vi.stubGlobal("fetch", fetch);
    const signal = new AbortController().signal;
    await expect(createHttpPlatform("http://127.0.0.1:8787", "token").agent.listChatTasks(signal)).resolves.toEqual({
      scope: null,
      tasks: [],
    });
    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:8787/api/agent/chat/tasks",
      expect.objectContaining({ signal, headers: expect.objectContaining({ "X-Shinsekai-Bridge-Token": "token" }) }),
    );
  });

  it("has no chat task cards in preview, like a host without an agent runtime", async () => {
    await expect(createAgentPreviewPlatform().listChatTasks()).rejects.toMatchObject({
      errorCode: "BACKEND_UNAVAILABLE",
      status: 503,
    });
    await expect(createAgentPreviewPlatform().replayChatTask("task")).rejects.toMatchObject({
      errorCode: "BACKEND_UNAVAILABLE",
      status: 503,
    });
  });

  it("asks the running chat to say a task's result again with an empty request", async () => {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ accepted: true }) }));
    vi.stubGlobal("fetch", fetch);
    await expect(createHttpPlatform("http://127.0.0.1:8787", "token").agent.replayChatTask("at/1")).resolves.toEqual({
      accepted: true,
    });
    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:8787/api/agent/chat/tasks/at%2F1/replay",
      expect.objectContaining({ method: "POST", body: "{}" }),
    );
  });

  it("preserves portable Agent error codes for UI recovery", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 409,
        json: async () => ({ error: "Session is busy", errorCode: "SESSION_BUSY" }),
      })),
    );
    await expect(
      createHttpPlatform("http://127.0.0.1:8787", "token").agent.closeSession("session"),
    ).rejects.toMatchObject({ errorCode: "SESSION_BUSY", status: 409 });
  });
});
