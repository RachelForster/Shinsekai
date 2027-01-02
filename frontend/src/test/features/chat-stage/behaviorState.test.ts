import { describe, expect, it } from "vitest";

import { buildChatStageViewModel, chatStageReducer, emptyChatState } from "../../../features/chat-stage/chatState";
import {
  buildBehaviorAdvanceCommand,
  buildBehaviorOptionCommand,
  chatOptionKey,
  isBehaviorChoiceOption,
} from "../../../features/chat-stage/state/behaviorCommands";

describe("behaviorState plumbing", () => {
  it("hydrates snapshot behavior state and hides InputLayer when hideInputLayer is true", () => {
    const state = chatStageReducer(emptyChatState, {
      type: "hydrate",
      snapshot: {
        ...emptyChatState,
        effectImage: null,
        eventSeq: 1,
        behavior: {
          behaviorId: "novel_theater",
          stateVersion: 3,
          stagePolicy: {
            hideInputLayer: true,
            playbackEndAction: "auto_advance",
            allowFreeTextInterject: true,
            allowUnboundSpeakers: true,
          },
          hud: { chapterTitle: "Chapter 1" },
          options: [{ id: "opt-1", label: "Continue", action: "advance" }],
        },
      },
    });

    expect(state.layers.input).toBe(false);
    const vm = buildChatStageViewModel(state);
    expect(vm.layers.input).toBe(false);
    expect(vm.behavior?.behaviorId).toBe("novel_theater");
    expect(vm.behavior?.stateVersion).toBe(3);
  });

  it("applies behavior.state.replace events and restores input when cleared", () => {
    const hiddenState = chatStageReducer(emptyChatState, {
      type: "event",
      event: {
        type: "behavior.state.replace",
        seq: 2,
        ts: 10,
        v: 1,
        behavior: {
          behaviorId: "novel_theater",
          stateVersion: 4,
          stagePolicy: {
            hideInputLayer: true,
            playbackEndAction: "show_options",
            allowFreeTextInterject: false,
            allowUnboundSpeakers: true,
          },
        },
      },
    });
    expect(hiddenState.layers.input).toBe(false);

    const clearedState = chatStageReducer(hiddenState, {
      type: "event",
      event: {
        type: "behavior.state.replace",
        seq: 3,
        ts: 20,
        v: 1,
        behavior: null,
      },
    });
    expect(clearedState.layers.input).toBe(true);
    expect(buildChatStageViewModel(clearedState).layers.input).toBe(true);
  });

  it("exposes behavior options when show_options settles and maps them to versioned commands", () => {
    const speakingState = chatStageReducer(emptyChatState, {
      type: "hydrate",
      snapshot: {
        ...emptyChatState,
        effectImage: null,
        eventSeq: 1,
        status: "speaking",
        dialogText: "Still talking...",
        characterName: "Alice",
        behavior: {
          behaviorId: "galgame_tutor",
          stateVersion: 7,
          stagePolicy: {
            hideInputLayer: false,
            playbackEndAction: "show_options",
            allowFreeTextInterject: false,
            allowUnboundSpeakers: true,
          },
          options: [
            { id: "opt-a", label: "Answer A", action: "answer", payload: { choice: "A" } },
            { id: "opt-b", label: "Answer B", action: "answer", payload: { choice: "B" } },
          ],
        },
      },
    });

    // While speaking, dialog remains visible and input is blocked by allowFreeTextInterject=false
    expect(speakingState.layers.input).toBe(false);
    expect(speakingState.layers.options).toBe(false);
    expect(buildChatStageViewModel(speakingState).inputDisabled).toBe(true);
    expect(buildChatStageViewModel(speakingState).options).toEqual([]);

    // Once idle, behavior options appear and map to versioned behavior-command payloads
    const idleState = chatStageReducer(speakingState, { status: "idle", type: "setStatus" });
    const idleVm = buildChatStageViewModel(idleState);
    expect(idleState.layers.options).toBe(true);
    expect(idleVm.options).toHaveLength(2);
    const first = idleVm.options[0];
    expect(isBehaviorChoiceOption(first)).toBe(true);
    expect(chatOptionKey(first)).toBe("behavior:7:opt-a");
    if (isBehaviorChoiceOption(first)) {
      const cmd = buildBehaviorOptionCommand(first);
      expect(cmd.commandId.length).toBeGreaterThan(0);
      expect(cmd.action).toBe("answer");
      expect(cmd.expectedStateVersion).toBe(7);
      expect(cmd.payload).toEqual({ choice: "A", optionId: "opt-a" });
    }
  });

  it("builds versioned advance commands only when playbackEndAction is auto_advance", () => {
    const autoCmd = buildBehaviorAdvanceCommand({
      behaviorId: "novel_theater",
      stateVersion: 9,
      stagePolicy: {
        hideInputLayer: true,
        playbackEndAction: "auto_advance",
        allowFreeTextInterject: true,
        allowUnboundSpeakers: true,
      },
    });
    expect(autoCmd).not.toBeNull();
    expect(autoCmd?.action).toBe("advance");
    expect(autoCmd?.expectedStateVersion).toBe(9);
    expect(autoCmd?.commandId.length).toBeGreaterThan(0);

    const idleCmd = buildBehaviorAdvanceCommand({
      behaviorId: "novel_theater",
      stateVersion: 9,
      stagePolicy: {
        hideInputLayer: true,
        playbackEndAction: "idle",
        allowFreeTextInterject: true,
        allowUnboundSpeakers: true,
      },
    });
    expect(idleCmd).toBeNull();
  });

  it("hides options during busy.show and suppresses clicked version optimistically until cleared", () => {
    const baseState = chatStageReducer(emptyChatState, {
      type: "hydrate",
      snapshot: {
        ...emptyChatState,
        effectImage: null,
        eventSeq: 1,
        status: "idle",
        behavior: {
          behaviorId: "werewolf",
          stateVersion: 12,
          stagePolicy: {
            hideInputLayer: false,
            playbackEndAction: "show_options",
            allowFreeTextInterject: true,
            allowUnboundSpeakers: true,
          },
          options: [{ id: "opt-vote", label: "Vote #2", action: "vote", payload: { targetId: "s2" } }],
        },
      },
    });
    expect(baseState.layers.options).toBe(true);

    const clickedState = chatStageReducer(baseState, {
      cmdId: "cmd-opt-1",
      expectedStateVersion: 12,
      type: "submitBehaviorCommand",
    });
    expect(clickedState.layers.options).toBe(false);
    expect(buildChatStageViewModel(clickedState).options).toEqual([]);

    const busyState = chatStageReducer(clickedState, {
      type: "event",
      event: { type: "busy.show", seq: 2, ts: 10, v: 1, text: "Everyone is voting...", durationSeconds: 0 },
    });
    expect(busyState.layers.busy).toBe(true);
    expect(busyState.layers.options).toBe(false);

    const unbusiedOldVersion = chatStageReducer(busyState, {
      type: "event",
      event: { type: "busy.hide", seq: 3, ts: 20, v: 1 },
    });
    expect(unbusiedOldVersion.layers.busy).toBe(false);
    expect(unbusiedOldVersion.layers.options).toBe(false);

    const wrongClear = chatStageReducer(unbusiedOldVersion, {
      cmdId: "cmd-other",
      type: "clearPendingBehaviorCommand",
    });
    expect(wrongClear.layers.options).toBe(false);

    const clearedPending = chatStageReducer(wrongClear, {
      cmdId: "cmd-opt-1",
      type: "clearPendingBehaviorCommand",
    });
    expect(clearedPending.layers.options).toBe(true);

    const replacedState = chatStageReducer(busyState, {
      type: "event",
      event: {
        type: "behavior.state.replace",
        seq: 4,
        ts: 30,
        v: 1,
        behavior: {
          behaviorId: "werewolf",
          stateVersion: 13,
          stagePolicy: {
            hideInputLayer: false,
            playbackEndAction: "show_options",
            allowFreeTextInterject: true,
            allowUnboundSpeakers: true,
          },
          options: [{ id: "opt-ack", label: "Confirm", action: "ack_phase", payload: { gate: "vote_result" } }],
        },
      },
    });
    expect(replacedState.pendingBehaviorCommand).toBeUndefined();
    expect(replacedState.layers.options).toBe(false);

    const finalState = chatStageReducer(replacedState, {
      type: "event",
      event: { type: "busy.hide", seq: 5, ts: 40, v: 1 },
    });
    expect(finalState.layers.options).toBe(true);
    expect(buildChatStageViewModel(finalState).options).toHaveLength(1);
  });

  it("settles pending behavior command on matching failed cmd.ack and preserves it across equal-seq polling snapshots", () => {
    const initialSnapshot = {
      ...emptyChatState,
      effectImage: null,
      eventSeq: 4,
      status: "idle" as const,
      behavior: {
        behaviorId: "werewolf",
        stateVersion: 9,
        stagePolicy: {
          hideInputLayer: false,
          playbackEndAction: "show_options" as const,
          allowFreeTextInterject: true,
          allowUnboundSpeakers: true,
        },
        options: [{ id: "opt-1", label: "Vote #3", action: "vote", payload: { targetId: "s3" } }],
      },
    };
    const baseState = chatStageReducer(emptyChatState, {
      type: "hydrate",
      snapshot: initialSnapshot,
    });
    const pendingState = chatStageReducer(baseState, {
      cmdId: "cmd-slow-9",
      expectedStateVersion: 9,
      type: "submitBehaviorCommand",
    });
    expect(pendingState.layers.options).toBe(false);

    // Equal-eventSeq polling snapshot must keep pending suppression active.
    const sameSeqSnapshot = chatStageReducer(pendingState, {
      type: "event",
      event: {
        type: "snapshot",
        seq: 4,
        ts: 100,
        v: 1,
        snapshot: initialSnapshot,
      },
    });
    expect(sameSeqSnapshot.pendingBehaviorCommand).toEqual({
      cmdId: "cmd-slow-9",
      eventSeq: 4,
      expectedStateVersion: 9,
    });
    expect(sameSeqSnapshot.layers.options).toBe(false);

    // Non-matching or ok cmd.ack leaves pending intact.
    const okAckState = chatStageReducer(sameSeqSnapshot, {
      type: "event",
      event: {
        type: "cmd.ack",
        seq: 5,
        ts: 110,
        v: 1,
        cmdId: "cmd-slow-9",
        commandType: "behavior-command",
        ok: true,
      },
    });
    expect(okAckState).toBe(sameSeqSnapshot);

    const otherFailAck = chatStageReducer(sameSeqSnapshot, {
      type: "event",
      event: {
        type: "cmd.ack",
        seq: 5,
        ts: 120,
        v: 1,
        cmdId: "cmd-unrelated",
        commandType: "behavior-command",
        ok: false,
        error: "other",
      },
    });
    expect(otherFailAck).toBe(sameSeqSnapshot);

    // Matching failed cmd.ack clears pending and restores options.
    const rejectedState = chatStageReducer(sameSeqSnapshot, {
      type: "event",
      event: {
        type: "cmd.ack",
        seq: 5,
        ts: 130,
        v: 1,
        cmdId: "cmd-slow-9",
        commandType: "behavior-command",
        ok: false,
        error: "Command rejected",
      },
    });
    expect(rejectedState.pendingBehaviorCommand).toBeUndefined();
    expect(rejectedState.layers.options).toBe(true);
    expect(buildChatStageViewModel(rejectedState).options).toHaveLength(1);

    // Higher-eventSeq snapshot (e.g. polling after a folded rejection ack) also clears pending.
    const newerSeqSnapshot = chatStageReducer(sameSeqSnapshot, {
      type: "event",
      event: {
        type: "snapshot",
        seq: 5,
        ts: 140,
        v: 1,
        snapshot: { ...initialSnapshot, eventSeq: 5 },
      },
    });
    expect(newerSeqSnapshot.pendingBehaviorCommand).toBeUndefined();
    expect(newerSeqSnapshot.layers.options).toBe(true);
  });

  it("reconciles pending behavior command on hydrate, lifecycle events, and setStatus", () => {
    const initialSnapshot = {
      ...emptyChatState,
      effectImage: null,
      eventSeq: 4,
      status: "idle" as const,
      behavior: {
        behaviorId: "werewolf",
        stateVersion: 9,
        stagePolicy: {
          hideInputLayer: false,
          playbackEndAction: "show_options" as const,
          allowFreeTextInterject: true,
          allowUnboundSpeakers: true,
        },
        options: [{ id: "opt-1", label: "Vote #3", action: "vote", payload: { targetId: "s3" } }],
      },
    };
    const baseState = chatStageReducer(emptyChatState, {
      type: "hydrate",
      snapshot: initialSnapshot,
    });
    const pendingState = chatStageReducer(baseState, {
      cmdId: "cmd-slow-9",
      expectedStateVersion: 9,
      type: "submitBehaviorCommand",
    });

    // setStatus("idle") must not bypass cmdId scoping.
    const afterSetStatus = chatStageReducer(pendingState, { status: "idle", type: "setStatus" });
    expect(afterSetStatus.pendingBehaviorCommand).toEqual(pendingState.pendingBehaviorCommand);
    expect(afterSetStatus.layers.options).toBe(false);

    // Direct hydrate preserves pending across equal-seq snapshots and clears on newer seq or closed session.
    const hydratedSameSeq = chatStageReducer(pendingState, {
      type: "hydrate",
      snapshot: initialSnapshot,
    });
    expect(hydratedSameSeq.pendingBehaviorCommand).toEqual(pendingState.pendingBehaviorCommand);
    expect(hydratedSameSeq.layers.options).toBe(false);

    const hydratedClosed = chatStageReducer(pendingState, {
      type: "hydrate",
      snapshot: { ...initialSnapshot, sessionClosedReason: "Ended" },
    });
    expect(hydratedClosed.pendingBehaviorCommand).toBeUndefined();

    const hydratedNewerSeq = chatStageReducer(pendingState, {
      type: "hydrate",
      snapshot: { ...initialSnapshot, eventSeq: 5 },
    });
    expect(hydratedNewerSeq.pendingBehaviorCommand).toBeUndefined();
    expect(hydratedNewerSeq.layers.options).toBe(true);

    // Stale out-of-order lifecycle events (seq <= eventSeq) must not clear pending.
    const staleReplyFinished = chatStageReducer(pendingState, {
      type: "event",
      event: { type: "reply.finished", seq: 4, ts: 150, v: 1 },
    });
    expect(staleReplyFinished.pendingBehaviorCommand).toEqual(pendingState.pendingBehaviorCommand);

    const staleReplace = chatStageReducer(pendingState, {
      type: "event",
      event: { type: "behavior.state.replace", seq: 4, ts: 155, v: 1, behavior: initialSnapshot.behavior },
    });
    expect(staleReplace.pendingBehaviorCommand).toEqual(pendingState.pendingBehaviorCommand);

    // Fresh reply.finished and session.closed clear pending.
    const freshReplyFinished = chatStageReducer(pendingState, {
      type: "event",
      event: { type: "reply.finished", seq: 5, ts: 160, v: 1 },
    });
    expect(freshReplyFinished.pendingBehaviorCommand).toBeUndefined();
    expect(freshReplyFinished.layers.options).toBe(true);

    const freshSessionClosed = chatStageReducer(pendingState, {
      type: "event",
      event: { type: "session.closed", seq: 5, ts: 170, v: 1, reason: "Session ended" },
    });
    expect(freshSessionClosed.pendingBehaviorCommand).toBeUndefined();
  });
});
