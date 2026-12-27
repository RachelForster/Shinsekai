import { describe, expect, it } from "vitest";

import { describeNow } from "../../../entities/agent/activityLabels";
import type { AgentActivityEntry } from "../../../entities/agent/events";

const start = Date.parse("2026-12-26T02:00:00Z");
const at = (seconds: number) => new Date(start + seconds * 1000).toISOString();
const t = ((key: string) => key) as Parameters<typeof describeNow>[2];

function activity(patch: Partial<AgentActivityEntry>): AgentActivityEntry {
  return {
    activityId: "a1",
    kind: "tool",
    name: "logs.read",
    target: "main.log",
    status: "running",
    startedAt: at(0),
    updatedAt: at(0),
    eventSeq: 1,
    ...patch,
  };
}

describe("what a running task does now", () => {
  it("names the step that runs and counts its seconds", () => {
    expect(describeNow([activity({})], start + 4000, t)).toEqual({
      label: "agent.activity.logs",
      target: "main.log",
      seconds: 4,
    });
  });

  it("has words before the first step", () => {
    expect(describeNow([], start, t)).toEqual({ label: "agent.live.begin", target: "", seconds: 0 });
  });

  it("fills the silence between two steps, and says so when it gets long", () => {
    const done = [
      activity({ status: "succeeded", updatedAt: at(3), eventSeq: 4 }),
      activity({ activityId: "a0", status: "succeeded", updatedAt: at(1), eventSeq: 2 }),
    ];
    expect(describeNow(done, start + 5000, t)).toEqual({ label: "agent.live.next", target: "", seconds: 2 });
    expect(describeNow(done, start + 20_000, t)).toMatchObject({ label: "agent.live.long", seconds: 17 });
  });

  it("does not count below zero when the other computer's clock is ahead", () => {
    expect(describeNow([activity({})], start - 9000, t).seconds).toBe(0);
  });
});
