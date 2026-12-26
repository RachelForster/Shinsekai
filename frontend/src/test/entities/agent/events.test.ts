import { describe, expect, it } from "vitest";
import { emptyTranscript, mergeAgentEvents } from "../../../entities/agent/events";
import type { AgentEventPage } from "../../../shared/platform/agentTypes";

describe("Agent persisted events", () => {
  it.each([
    ["playwright_search_web", { query: "人物 作品 百度百科" }, "人物 作品 百度百科"],
    ["playwright_navigate", { url: "https://example.com/wiki" }, "https://example.com/wiki"],
    ["playwright_get_text", {}, "com.shinsekai.playwright_browser"],
  ])("shows the real plugin activity for %s", (toolName, argumentsValue, target) => {
    const transcript = mergeAgentEvents(emptyTranscript("task"), {
      taskId: "task",
      nextSeq: 1,
      events: [
        {
          taskId: "task",
          schemaVersion: 1,
          timestamp: "2026-10-07T00:00:00Z",
          eventSeq: 1,
          type: "tool.started",
          payload: {
            call: {
              callId: "browser-call",
              name: "shinsekai.bridge.write",
              arguments: {
                operation: "plugins.tools.invoke",
                params: { plugin_id: "com.shinsekai.playwright_browser", tool_name: toolName },
                body: { arguments: argumentsValue },
              },
            },
          },
        },
      ],
    });
    expect(transcript.activities[0]).toMatchObject({ name: toolName, target, status: "running" });
  });
  it("deduplicates replayed deltas and replaces them with authoritative completed text", () => {
    const event = { taskId: "task", schemaVersion: 1, timestamp: "2026-10-06T00:00:00Z" };
    const page: AgentEventPage = {
      taskId: "task",
      nextSeq: 2,
      events: [
        { ...event, eventSeq: 1, type: "message.delta", payload: { messageId: "m", delta: "hel" } },
        { ...event, eventSeq: 2, type: "message.delta", payload: { messageId: "m", delta: "lo" } },
      ],
    };
    const initial = emptyTranscript("task");
    const first = mergeAgentEvents(initial, page);
    const replay = mergeAgentEvents(first, page);
    expect(replay.messages[0].text).toBe("hello");
    expect(initial.messages).toEqual([]);
    const completed = mergeAgentEvents(replay, {
      taskId: "task",
      nextSeq: 3,
      events: [{ ...event, eventSeq: 3, type: "message.completed", payload: { messageId: "m", text: "final text" } }],
    });
    expect(completed.messages).toEqual([{ id: "m", text: "final text", complete: true }]);
  });

  it("drops a question nobody answered once it expires, but not a newer one", () => {
    const event = { taskId: "task", schemaVersion: 1, timestamp: "2026-12-15T00:00:00Z" };
    const asked = (eventSeq: number, inputRequestId: string) => ({
      ...event,
      eventSeq,
      type: "input.requested",
      payload: { inputRequestId, kind: "confirmation", question: "Allow?", options: [], expiresAt: null },
    });
    const expired = (eventSeq: number, inputRequestId: string) => ({
      ...event,
      eventSeq,
      type: "input.expired",
      payload: { inputRequestId },
    });
    const first = mergeAgentEvents(emptyTranscript("task"), {
      taskId: "task",
      nextSeq: 2,
      events: [asked(1, "first"), expired(2, "first")],
    });
    expect(first.input).toBeNull();
    expect(first.expiredInput?.inputRequestId).toBe("first");
    const second = mergeAgentEvents(first, {
      taskId: "task",
      nextSeq: 4,
      events: [asked(3, "second"), expired(4, "first")],
    });
    expect(second.input?.inputRequestId).toBe("second");
    expect(second.expiredInput).toBeNull();
    const finished = mergeAgentEvents(
      mergeAgentEvents(second, { taskId: "task", nextSeq: 5, events: [expired(5, "second")] }),
      { taskId: "task", nextSeq: 6, events: [{ ...event, eventSeq: 6, type: "task.completed", payload: {} }] },
    );
    expect(finished.expiredInput).toBeNull();
  });

  it("keeps the latest step list and leaves plan calls out of the tools and activities", () => {
    const event = { taskId: "task", schemaVersion: 1, timestamp: "2026-12-18T00:00:00Z" };
    const started = (eventSeq: number, name: string, argumentsValue: unknown) => ({
      ...event,
      eventSeq,
      type: "tool.started",
      payload: { call: { callId: `call-${eventSeq}`, name, arguments: argumentsValue } },
    });
    const completed = (eventSeq: number, callId: string, ok = true) => ({
      ...event,
      eventSeq,
      type: "tool.completed",
      payload: { result: { callId, ok } },
    });
    const first = mergeAgentEvents(emptyTranscript("task"), {
      taskId: "task",
      nextSeq: 2,
      events: [
        started(1, "shinsekai.plan", {
          steps: [
            { title: "Read the log", status: "in_progress" },
            { title: "Report", status: "pending" },
          ],
        }),
        completed(2, "call-1"),
      ],
    });
    expect(first.plan).toEqual([
      { title: "Read the log", status: "in_progress" },
      { title: "Report", status: "pending" },
    ]);
    const steps = [
      { title: "Read the log", status: "completed" },
      { title: "Fix the setting", status: "in_progress" },
      { title: "Report", status: "pending" },
    ];
    const second = mergeAgentEvents(first, {
      taskId: "task",
      nextSeq: 7,
      events: [
        started(3, "shinsekai.bridge.read", { operation: "characters.get", params: { name: "Alice" } }),
        started(4, "shinsekai.plan", { steps }),
        completed(5, "call-4"),
        // The host refuses an empty list, so the one it accepted stays.
        started(6, "shinsekai.plan", { steps: [] }),
        completed(7, "call-6", false),
      ],
    });
    expect(second.plan).toEqual(steps);
    expect(second.tools.map((tool) => tool.name)).toEqual(["shinsekai.bridge.read"]);
    expect(second.activities.map((activity) => activity.name)).toEqual(["characters.get"]);
    expect(second.timeline).toEqual([{ kind: "activity", id: "host:call-3" }]);
    expect(first.plan).toHaveLength(2);
  });

  it("joins the thinking of one message and keeps everything in the order it happened", () => {
    const event = { taskId: "task", schemaVersion: 1, timestamp: "2026-12-18T00:00:00Z" };
    const delta = (eventSeq: number, type: "thinking.delta" | "message.delta", messageId: string, text: string) => ({
      ...event,
      eventSeq,
      type,
      payload: { messageId, delta: text },
    });
    const read = {
      ...event,
      eventSeq: 4,
      type: "activity.updated",
      payload: { activityId: "read-1", kind: "tool", name: "read", status: "running", target: "a.log" },
    };
    const events = [
      delta(1, "thinking.delta", "m1", "Look at "),
      delta(2, "thinking.delta", "m1", "the log."),
      delta(3, "message.delta", "m1", "Reading it."),
      read,
      delta(5, "thinking.delta", "m2", "The port "),
    ];
    const first = mergeAgentEvents(emptyTranscript("task"), { taskId: "task", nextSeq: 5, events });
    expect(mergeAgentEvents(first, { taskId: "task", nextSeq: 5, events })).toEqual(first);
    // The next page overlaps the one before it.
    const second = mergeAgentEvents(first, {
      taskId: "task",
      nextSeq: 7,
      events: [
        ...events.slice(3),
        delta(6, "thinking.delta", "m2", "is taken."),
        delta(7, "message.delta", "m2", "Change the port."),
      ],
    });
    expect(second.thinking).toEqual([
      { id: "m1", text: "Look at the log." },
      { id: "m2", text: "The port is taken." },
    ]);
    expect(second.timeline).toEqual([
      { kind: "thinking", id: "m1" },
      { kind: "message", id: "m1" },
      { kind: "activity", id: "read-1" },
      { kind: "thinking", id: "m2" },
      { kind: "message", id: "m2" },
    ]);
    expect(first.thinking[1].text).toBe("The port ");
  });

  it("advances past unknown events, retains cursors, and rejects another task's page", () => {
    const initial = emptyTranscript("task");
    const next = mergeAgentEvents(initial, { taskId: "task", events: [], nextSeq: 50 });
    expect(next.nextSeq).toBe(50);
    expect(mergeAgentEvents(next, { taskId: "other", events: [], nextSeq: 100 })).toBe(next);
    expect(mergeAgentEvents(next, { taskId: "task", events: [], nextSeq: 0 }).nextSeq).toBe(50);
  });

  it("replays interleaved native activity and host tools without duplicates or losing timestamps", () => {
    const event = { taskId: "task", schemaVersion: 1, timestamp: "2026-10-06T00:00:00Z" };
    const page: AgentEventPage = {
      taskId: "task",
      nextSeq: 2,
      events: [
        {
          ...event,
          eventSeq: 1,
          type: "activity.updated",
          payload: {
            activityId: "attempt:call",
            kind: "tool",
            name: "read",
            status: "running",
            target: "/skills/guide/SKILL.md",
          },
        },
        {
          ...event,
          eventSeq: 2,
          type: "tool.started",
          payload: {
            call: {
              callId: "call",
              name: "shinsekai.bridge.read",
              arguments: { operation: "characters.get", params: { name: "Alice" } },
            },
          },
        },
      ],
    };
    const first = mergeAgentEvents(emptyTranscript("task"), page);
    const replay = mergeAgentEvents(first, page);
    expect(replay.activities).toHaveLength(2);
    const end = "2026-10-06T00:00:05Z";
    const finished = mergeAgentEvents(replay, {
      taskId: "task",
      nextSeq: 4,
      events: [
        {
          ...event,
          timestamp: end,
          eventSeq: 3,
          type: "activity.updated",
          payload: {
            activityId: "attempt:call",
            kind: "tool",
            name: "read",
            status: "succeeded",
            target: "/skills/guide/SKILL.md",
          },
        },
        {
          ...event,
          timestamp: end,
          eventSeq: 4,
          type: "tool.completed",
          payload: { result: { callId: "call", ok: false, error: { message: "not found" } } },
        },
      ],
    });
    expect(finished.activities.map(({ name, target, status }) => ({ name, target, status }))).toEqual([
      { name: "read", target: "/skills/guide/SKILL.md", status: "succeeded" },
      { name: "characters.get", target: "Alice", status: "failed" },
    ]);
    expect(finished.activities[0].startedAt).toBe(event.timestamp);
    expect(finished.activities[0].updatedAt).toBe(end);
    expect(first.activities.every((activity) => activity.status === "running")).toBe(true);
    expect(first.tools[0].result).toBeUndefined();
  });
});
