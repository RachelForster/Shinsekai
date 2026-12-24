import { describe, expect, it } from "vitest";

import goldenData from "../../../../../test/fixtures/chat_stage_event_parity_golden.json";
import { emptyChatState } from "../../../features/chat-stage/chatState";
import { dispatchFoldedStageEvent } from "../../../features/chat-stage/state/eventHandlers";
import { applyStageEvent } from "../../../features/chat-stage/state/events";
import type { ChatStageState } from "../../../features/chat-stage/state/types";
import type { ChatStageEvent } from "../../../shared/platform/slices/chatTypes";

interface GoldenScenario {
  id: string;
  events: ChatStageEvent[];
  checkpoints?: Record<string, { eventIndex: number; expected: Record<string, unknown> }>;
  tailEvents?: ChatStageEvent[];
  expected: Record<string, unknown>;
}

const GOLDEN = goldenData as unknown as { scenarios: GoldenScenario[] };

function assertExpectedSubset(state: ChatStageState, expected: Record<string, unknown>) {
  for (const [key, expVal] of Object.entries(expected)) {
    if (key === "spritesCount") {
      expect(state.sprites).toHaveLength(expVal as number);
    } else if (key === "sprites") {
      expect(state.sprites.map((s) => ({ characterName: s.characterName, slot: s.slot }))).toEqual(expVal);
    } else if (key === "ambientEffects") {
      expect(
        (state.ambientEffects ?? []).map((item) => ({
          audioUrl: item.audioUrl ?? "",
          key: item.key,
          layer: item.layer,
        })),
      ).toEqual(expVal);
    } else if (key === "loopingEffects") {
      expect((state.loopingEffects ?? []).map((item) => ({ key: item.key, url: item.url }))).toEqual(expVal);
    } else if (expVal === null && (key === "dialogErrorCode" || key === "dialogMessageKey")) {
      expect((state as unknown as Record<string, unknown>)[key]).toBeUndefined();
    } else {
      expect((state as unknown as Record<string, unknown>)[key]).toEqual(expVal);
    }
  }
}

describe("stageEventParity", () => {
  it.each(GOLDEN.scenarios)("matches backend golden scenario: $id", (scenario) => {
    let state = emptyChatState;
    const checkpoints = Object.values(scenario.checkpoints ?? {});

    scenario.events.forEach((event, idx) => {
      state = applyStageEvent(state, event, idx * 100);
      for (const cp of checkpoints) {
        if (cp.eventIndex === idx) {
          assertExpectedSubset(state, cp.expected);
        }
      }
    });

    for (const event of scenario.tailEvents ?? []) {
      state = applyStageEvent(state, event, 1000);
    }

    assertExpectedSubset(state, scenario.expected);
  });

  it("uses ctx.eventSeq across player.portrait.show, presentation.restore, and replay.state", () => {
    const base = { ...emptyChatState, eventSeq: 5 };

    const portrait = dispatchFoldedStageEvent(
      base,
      {
        characterName: "Mio",
        crop: { x: 0, y: 0, zoom: 1 },
        seq: 3,
        ts: 1,
        type: "player.portrait.show",
        url: "media://mio.png",
        v: 1,
      },
      { eventSeq: 99, receivedAt: 10 },
    );
    expect(portrait.eventSeq).toBe(99);

    const restored = dispatchFoldedStageEvent(
      base,
      {
        presentation: { dialogText: "Restored", options: [], sprites: [] },
        seq: 4,
        ts: 2,
        type: "presentation.restore",
        v: 1,
      },
      { eventSeq: 101, receivedAt: 20 },
    );
    expect(restored.eventSeq).toBe(101);

    const replayed = dispatchFoldedStageEvent(
      base,
      {
        replay: null,
        seq: 6,
        ts: 3,
        type: "replay.state",
        v: 1,
      },
      { eventSeq: 102, receivedAt: 30 },
    );
    expect(replayed.eventSeq).toBe(102);
    expect(replayed.status).toBe("idle");
  });
});
