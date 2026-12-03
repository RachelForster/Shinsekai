import type { ChatStageEvent } from "../../../shared/platform/types";
import { dispatchFoldedStageEvent } from "./eventHandlers";
import { withResolvedLayers } from "./layers";
import type { ChatStageState } from "./types";

export function applyStageEvent(state: ChatStageState, event: ChatStageEvent, receivedAt = 0): ChatStageState {
  if (event.type === "transport.state") {
    return withResolvedLayers({
      ...state,
      transportMode: event.transport,
      transportState: event.state,
    });
  }
  if (event.type === "cmd.ack") {
    if (event.seq > 0 && event.seq <= state.eventSeq) {
      return state;
    }
    const pending = state.pendingBehaviorCommand;
    if (event.commandType === "behavior-command" && pending && pending.cmdId === event.cmdId && !event.ok) {
      return withResolvedLayers({
        ...state,
        eventSeq: Math.max(state.eventSeq, event.seq),
        pendingBehaviorCommand: undefined,
      });
    }
    return state;
  }
  if (event.type !== "snapshot" && event.seq <= state.eventSeq) {
    return state;
  }
  return dispatchFoldedStageEvent(state, event, {
    eventSeq: Math.max(state.eventSeq, event.seq),
    receivedAt,
  });
}
