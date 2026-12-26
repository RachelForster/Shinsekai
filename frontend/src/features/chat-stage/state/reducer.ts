import { mergeChatAttachmentInputs } from "../attachments";
import type { ChatOption } from "../../../shared/platform/types";
import { emptyChatState } from "./initialState";
import { applyStageEvent } from "./events";
import { clearTransientNotificationState, withResolvedLayers } from "./layers";
import { hydrateFromSnapshot, snapshotEventSeq } from "./snapshot";
import { normalizedUserDisplayName } from "./text";
import type { ChatStageAction, ChatStageState } from "./types";

function sameChatOption(left: ChatOption, right: ChatOption): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (typeof left === "string" || typeof right === "string") {
    return left === right;
  }
  const leftRecord = left as unknown as Record<string, unknown>;
  const rightRecord = right as unknown as Record<string, unknown>;
  const keys = new Set([...Object.keys(leftRecord), ...Object.keys(rightRecord)]);
  for (const key of keys) {
    if (!Object.is(leftRecord[key], rightRecord[key])) {
      return false;
    }
  }
  return true;
}

function sameOptionList(left: readonly ChatOption[], right: readonly ChatOption[]): boolean {
  return left.length === right.length && left.every((item, index) => sameChatOption(item, right[index]));
}

function isSpeakerlessSystemDialogEvent(event: Extract<ChatStageAction, { type: "event" }>["event"]): boolean {
  return event.type === "dialog.end" && Boolean(event.isSystem) && !event.speaker.trim();
}

function preserveOptimisticPresentation(state: ChatStageState, next: ChatStageState): ChatStageState {
  return withResolvedLayers({
    ...next,
    characterName: state.characterName,
    dialogErrorCode: state.dialogErrorCode,
    dialogErrorParams: state.dialogErrorParams,
    dialogHtml: state.dialogHtml,
    dialogMessageKey: state.dialogMessageKey,
    dialogMessageParams: state.dialogMessageParams,
    dialogText: state.dialogText,
    inputAttachments: state.inputAttachments,
    inputDraft: state.inputDraft,
    isSystemDialog: state.isSystemDialog,
    optimisticSubmission: state.optimisticSubmission,
    options: [...state.options],
    sessionClosedReason: state.sessionClosedReason,
    status: state.status,
    statusMessage: state.statusMessage,
    systemMessageText: state.systemMessageText,
  });
}

function snapshotReplacesOptimisticPresentation(
  state: ChatStageState,
  snapshot: ChatStageState,
  authoritativeEventSeq: number,
): boolean {
  const optimistic = state.optimisticSubmission;
  if (!optimistic) {
    return true;
  }
  if (snapshot.sessionClosedReason) {
    return true;
  }
  if (snapshot.isSystemDialog) {
    // Speakerless system notices keep prior turn dialogue/options intact; only replace on brand-new options.
    return snapshot.options.length > 0 && !sameOptionList(snapshot.options, optimistic.previous.options);
  }
  if (snapshot.options.length > 0) {
    return true;
  }
  if (authoritativeEventSeq <= optimistic.eventSeq) {
    return false;
  }
  const dialogText = snapshot.dialogText.trim();
  const dialogHtml = snapshot.dialogHtml?.trim();
  const speaker = snapshot.characterName?.trim();
  const statusMessage = snapshot.statusMessage?.trim();
  const userName = normalizedUserDisplayName(state.userDisplayName);
  const hasDialogContent = Boolean(dialogHtml || dialogText);
  const isCommandFeedback = Boolean(statusMessage && !dialogHtml && statusMessage === dialogText);
  if (!hasDialogContent || isCommandFeedback) {
    return false;
  }
  return Boolean(speaker && speaker !== userName);
}

function shouldPreservePendingBehaviorCommand(
  state: ChatStageState,
  next: ChatStageState,
  authoritativeEventSeq: number,
): boolean {
  const pending = state.pendingBehaviorCommand;
  if (!pending) {
    return false;
  }
  if (state.sessionId && next.sessionId && next.sessionId !== state.sessionId) {
    return false;
  }
  if (next.sessionClosedReason) {
    return false;
  }
  return authoritativeEventSeq <= pending.eventSeq && next.behavior?.stateVersion === pending.expectedStateVersion;
}

function reconcilePendingBehaviorCommandOnEvent(
  state: ChatStageState,
  folded: ChatStageState,
  event: Extract<ChatStageAction, { type: "event" }>["event"],
): ChatStageState {
  if (folded === state || !state.pendingBehaviorCommand) {
    return folded;
  }
  if (state.sessionId && folded.sessionId && folded.sessionId !== state.sessionId) {
    return folded.pendingBehaviorCommand
      ? withResolvedLayers({ ...folded, pendingBehaviorCommand: undefined })
      : folded;
  }
  if (event.type === "snapshot") {
    const authoritativeEventSeq = Math.max(snapshotEventSeq(event.snapshot), event.seq);
    return shouldPreservePendingBehaviorCommand(state, folded, authoritativeEventSeq)
      ? withResolvedLayers({ ...folded, pendingBehaviorCommand: state.pendingBehaviorCommand })
      : folded;
  }
  if (event.type === "behavior.state.replace" || event.type === "reply.finished" || event.type === "session.closed") {
    return withResolvedLayers({ ...folded, pendingBehaviorCommand: undefined });
  }
  return folded;
}

function submitUserMessageState(
  state: ChatStageState,
  {
    queued,
    source = "send-message",
    text,
  }: {
    queued?: boolean;
    source?: "send-message" | "submit-option";
    text: string;
  },
): ChatStageState {
  const optimisticSubmission: NonNullable<ChatStageState["optimisticSubmission"]> = {
    attachmentsEditedAfterSubmission: false,
    draftEditedAfterSubmission: false,
    eventSeq: state.eventSeq,
    previous: {
      characterName: state.characterName,
      dialogErrorCode: state.dialogErrorCode,
      dialogErrorParams: state.dialogErrorParams,
      dialogHtml: state.dialogHtml,
      dialogMessageKey: state.dialogMessageKey,
      dialogMessageParams: state.dialogMessageParams,
      dialogText: state.dialogText,
      error: state.error,
      inputDraft: state.inputDraft,
      inputAttachments: state.inputAttachments.map((attachment) => ({ ...attachment })),
      notificationMessageKey: state.notificationMessageKey,
      notificationMessageParams: state.notificationMessageParams,
      notificationText: state.notificationText,
      options: [...state.options],
      sessionClosedReason: state.sessionClosedReason,
      status: state.status,
      statusMessage: state.statusMessage,
      systemMessageText: state.systemMessageText,
    },
    source,
    text,
  };
  if (queued) {
    // Batch/queued submissions must still show the user's own message instead of
    // leaving the previous turn's reply on screen (which reads as the dialogue
    // "rolling back" to the last message). Present it like a normal submission; the
    // batch flush timing is handled by the command layer, not the presentation.
    return withResolvedLayers({
      ...clearTransientNotificationState(state),
      characterName: normalizedUserDisplayName(state.userDisplayName),
      dialogErrorCode: undefined,
      dialogErrorParams: undefined,
      dialogHtml: undefined,
      dialogMessageKey: undefined,
      dialogMessageParams: undefined,
      dialogText: text,
      inputAttachments: [],
      inputDraft: "",
      isSystemDialog: undefined,
      optimisticSubmission,
      options: [],
    });
  }
  return withResolvedLayers({
    ...clearTransientNotificationState(state),
    characterName: normalizedUserDisplayName(state.userDisplayName),
    dialogErrorCode: undefined,
    dialogErrorParams: undefined,
    dialogHtml: undefined,
    dialogMessageKey: undefined,
    dialogMessageParams: undefined,
    dialogText: text,
    error: undefined,
    inputDraft: "",
    inputAttachments: [],
    isSystemDialog: undefined,
    optimisticSubmission,
    options: [],
    sessionClosedReason: undefined,
    status: "generating",
    statusMessage: undefined,
    systemMessageText: undefined,
  });
}

export function chatStageReducer(state: ChatStageState, action: ChatStageAction): ChatStageState {
  switch (action.type) {
    case "event": {
      if (action.event.type === "cmd.ack") {
        if (action.event.seq > 0 && action.event.seq <= state.eventSeq) {
          return state;
        }
        const pending = state.pendingBehaviorCommand;
        if (
          pending &&
          action.event.commandType === "behavior-command" &&
          pending.cmdId === action.event.cmdId &&
          !action.event.ok
        ) {
          return withResolvedLayers({
            ...state,
            eventSeq: Math.max(state.eventSeq, action.event.seq),
            pendingBehaviorCommand: undefined,
          });
        }
        return state;
      }
      const folded = applyStageEvent(state, action.event, action.receivedAt);
      const next = reconcilePendingBehaviorCommandOnEvent(state, folded, action.event);
      if (
        next !== state &&
        action.event.type === "asr.final" &&
        action.event.text.trim() &&
        !state.optimisticSubmission
      ) {
        return submitUserMessageState(next, {
          queued: next.turnOptions.batchEnabled,
          text: action.event.text.trim(),
        });
      }
      if (
        (state.sessionId && next.sessionId && next.sessionId !== state.sessionId) ||
        !state.optimisticSubmission ||
        next === state
      ) {
        return next;
      }
      if (action.event.type === "snapshot") {
        const authoritativeEventSeq = Math.max(snapshotEventSeq(action.event.snapshot), action.event.seq);
        if (authoritativeEventSeq <= state.eventSeq) {
          return state;
        }
        return snapshotReplacesOptimisticPresentation(state, next, authoritativeEventSeq)
          ? { ...next, optimisticSubmission: undefined }
          : preserveOptimisticPresentation(state, next);
      }
      if (isSpeakerlessSystemDialogEvent(action.event)) {
        return preserveOptimisticPresentation(state, next);
      }
      if (["dialog.end", "options.show", "session.closed"].includes(action.event.type)) {
        return { ...next, optimisticSubmission: undefined };
      }
      return next;
    }
    case "replaceSession":
      return hydrateFromSnapshot(emptyChatState, action.snapshot, action.receivedAt);
    case "hydrate": {
      const folded = hydrateFromSnapshot(state, action.snapshot, action.receivedAt);
      const next =
        folded !== state && shouldPreservePendingBehaviorCommand(state, folded, snapshotEventSeq(action.snapshot))
          ? withResolvedLayers({ ...folded, pendingBehaviorCommand: state.pendingBehaviorCommand })
          : folded;
      if (
        (state.sessionId && next.sessionId && next.sessionId !== state.sessionId) ||
        !state.optimisticSubmission ||
        next === state
      ) {
        return next;
      }
      // Hydration requests may have started before the user submitted. Keep the
      // local presentation until the event stream publishes a newer response.
      return action.snapshot.sessionClosedReason
        ? { ...next, optimisticSubmission: undefined }
        : preserveOptimisticPresentation(state, next);
    }
    case "submitUserMessage":
      return submitUserMessageState(state, action);
    case "submitBehaviorCommand":
      return withResolvedLayers({
        ...state,
        pendingBehaviorCommand: {
          cmdId: action.cmdId,
          eventSeq: state.eventSeq,
          expectedStateVersion: action.expectedStateVersion,
        },
      });
    case "clearPendingBehaviorCommand":
      if (!state.pendingBehaviorCommand || state.pendingBehaviorCommand.cmdId !== action.cmdId) {
        return state;
      }
      return withResolvedLayers({
        ...state,
        pendingBehaviorCommand: undefined,
      });
    case "rollbackUserSubmission": {
      const optimistic = state.optimisticSubmission;
      if (!optimistic || optimistic.source !== action.source) {
        return state;
      }
      const inputDraft = optimistic.draftEditedAfterSubmission ? state.inputDraft : optimistic.previous.inputDraft;
      const inputAttachments = optimistic.attachmentsEditedAfterSubmission
        ? state.inputAttachments
        : optimistic.previous.inputAttachments;
      return withResolvedLayers({
        ...state,
        ...optimistic.previous,
        inputDraft,
        inputAttachments: inputAttachments.map((attachment) => ({ ...attachment })),
        options: [...optimistic.previous.options],
        optimisticSubmission: undefined,
      });
    }
    case "setHistoryEntries":
      return withResolvedLayers({
        ...state,
        historyEntries: action.historyEntries.map((entry) => ({ ...entry })),
      });
    case "addAttachments":
      return withResolvedLayers({
        ...state,
        inputAttachments: mergeChatAttachmentInputs(state.inputAttachments, action.attachments),
        optimisticSubmission: state.optimisticSubmission
          ? { ...state.optimisticSubmission, attachmentsEditedAfterSubmission: true }
          : undefined,
      });
    case "setAttachments":
      return withResolvedLayers({
        ...state,
        inputAttachments: action.attachments.map((attachment) => ({ ...attachment })),
        optimisticSubmission: state.optimisticSubmission
          ? { ...state.optimisticSubmission, attachmentsEditedAfterSubmission: true }
          : undefined,
      });
    case "setDraft":
      return withResolvedLayers({
        ...state,
        inputDraft: action.text,
        optimisticSubmission: state.optimisticSubmission
          ? { ...state.optimisticSubmission, draftEditedAfterSubmission: true }
          : undefined,
      });
    case "setTurnOptions":
      return withResolvedLayers({
        ...state,
        turnOptions: { ...action.options },
      });
    case "setStatus":
      return withResolvedLayers({
        ...state,
        sessionClosedReason: undefined,
        status: action.status,
      });
    case "dismissCg":
      if (!state.cgPath) {
        return state;
      }
      return withResolvedLayers({
        ...state,
        cgPath: undefined,
      });
    case "error":
      return withResolvedLayers({
        ...state,
        error: action.message,
        pendingBehaviorCommand: undefined,
        status: "error",
      });
    default:
      return state;
  }
}
