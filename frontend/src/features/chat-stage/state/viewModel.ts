import { resolveStructuredMessage, type TranslateFn } from "../../../shared/i18n";
import { isBehaviorFreeTextBlocked, resolveBehaviorOptions } from "./behaviorCommands";
import {
  normalizeDialogView,
  normalizedUserDisplayName,
  normalizeTokenUsageText,
  systemPromptTextFromState,
} from "./text";
import type { ChatStageState, ChatStageViewModel } from "./types";
import { chatStageSpriteCharacterName } from "./sprites";

function thinkingCharacterName(state: ChatStageState): string | undefined {
  if (!state.optimisticSubmission || state.status !== "generating" || state.error || state.sessionClosedReason)
    return undefined;
  const user = normalizedUserDisplayName(state.userDisplayName);
  // A reply can arrive before its status update; return attention immediately.
  if (state.characterName?.trim() && state.characterName.trim() !== user) return undefined;
  const names = [...new Set(state.sprites.map(chatStageSpriteCharacterName).filter(Boolean))];
  const previous = state.optimisticSubmission.previous.characterName?.trim();
  if (previous && previous !== user && names.includes(previous)) return previous;
  // An unknown addressee in a group is safer than choosing the first character.
  return names.length === 1 ? names[0] : undefined;
}

export function buildChatStageViewModel(state: ChatStageState, t?: TranslateFn): ChatStageViewModel {
  const pendingBatchText = (state.turnState.pendingMessages ?? []).filter((message) => message.trim()).join("\n");
  const hasStructuredDialog = Boolean(
    !state.error && !pendingBatchText && (state.dialogMessageKey || state.dialogErrorCode),
  );
  const resolvedStructuredDialog = hasStructuredDialog
    ? resolveStructuredMessage(
        {
          errorCode: state.dialogErrorCode,
          errorParams: state.dialogErrorParams,
          fallback: state.systemMessageText?.trim() || state.statusMessage?.trim() || state.dialogText,
          messageKey: state.dialogMessageKey,
          messageParams: state.dialogMessageParams,
        },
        t,
      )
    : undefined;
  const dialog = normalizeDialogView(
    state.error ? undefined : pendingBatchText ? normalizedUserDisplayName(state.userDisplayName) : state.characterName,
    state.error ?? (pendingBatchText || (resolvedStructuredDialog ?? state.dialogText)),
    state.error || pendingBatchText || hasStructuredDialog ? undefined : state.dialogHtml,
    state.userDisplayName,
  );
  const tokenUsageText = normalizeTokenUsageText(state.numericInfo, state.status);
  const systemPromptText = pendingBatchText
    ? undefined
    : systemPromptTextFromState(state, dialog.dialogText, resolvedStructuredDialog);
  const systemMessageText = pendingBatchText
    ? undefined
    : state.systemMessageText?.trim()
      ? (resolvedStructuredDialog ?? state.systemMessageText.trim())
      : undefined;
  const resolvedNotificationText = state.notificationMessageKey
    ? resolveStructuredMessage(
        {
          fallback: state.notificationText,
          messageKey: state.notificationMessageKey,
          messageParams: state.notificationMessageParams,
        },
        t,
      )
    : state.notificationText;
  const notificationText = pendingBatchText
    ? undefined
    : resolvedNotificationText || systemMessageText || systemPromptText;
  const layers = {
    ...state.layers,
    dialog:
      (state.layers.dialog || Boolean(pendingBatchText)) &&
      !systemMessageText &&
      !systemPromptText &&
      Boolean(dialog.dialogHtml || dialog.dialogText),
    notification: Boolean(notificationText),
    options: pendingBatchText ? false : state.layers.options,
  };
  const effectiveOptions = state.options.length > 0 ? state.options : resolveBehaviorOptions(state);
  return {
    asrAudioSource: state.asrAudioSource,
    asrEnabled: Boolean(state.asrEnabled),
    asrLoading: Boolean(state.asrLoading),
    asrOwnerRendererId: state.asrOwnerRendererId,
    asrRunning: Boolean(state.asrRunning),
    backgroundPath: state.backgroundPath,
    backgroundTransition: state.backgroundTransition ?? null,
    behavior: state.behavior ?? null,
    bgmPath: state.bgmPath,
    busyKind: state.busyKind || "reply",
    busyText: state.busyText,
    cgPath: state.cgPath,
    dialogCharacterName: systemPromptText ? undefined : dialog.characterName,
    thinkingCharacterName: thinkingCharacterName(state),
    dialogHtml: systemPromptText ? undefined : dialog.dialogHtml,
    dialogText: systemPromptText ? "" : dialog.dialogText,
    inputAttachments: state.inputAttachments,
    inputDisabled:
      Boolean(state.replay) ||
      Boolean(state.toolConfirmation) ||
      !state.layers.input ||
      isBehaviorFreeTextBlocked(state.behavior) ||
      ((state.status === "generating" || state.status === "streaming") && !state.turnOptions.interruptEnabled),
    inputDraft: state.inputDraft,
    layers,
    notificationKind:
      state.error || state.status === "error" || (notificationText && notificationText === state.sessionClosedReason)
        ? "error"
        : "system",
    notificationText,
    options: effectiveOptions,
    perception: state.perception ?? null,
    spriteMotions: state.spriteMotions,
    spriteReaction: state.spriteReaction ?? null,
    sprites: state.sprites,
    stats: state.stats ?? [],
    story: state.story,
    status: state.replay ? "replaying" : state.status,
    statusText: state.replay ? "replaying" : state.status,
    tokenUsageText,
    toolConfirmation: state.toolConfirmation,
    watchingNotice: state.perception?.serviceUnreachable ? t?.("chat.perception.notWatching") : undefined,
    transportMode: state.transportMode,
    transportState: state.transportState,
    userDisplayName: normalizedUserDisplayName(state.userDisplayName),
    voiceLanguage: state.voiceLanguage,
  };
}
