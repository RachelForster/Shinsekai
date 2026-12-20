import { useCallback, useState } from "react";

import type { ChatStageSpriteReaction } from "../state/types";
import { useReactionTiming } from "./useReactionTiming";

interface UseMiniAvatarBubbleContentOptions {
  canAdvance: boolean;
  dismissLine: () => void;
  hasInteractiveOptions: boolean;
  isSpeaking: boolean;
  isThinking: boolean;
  lineAvailable: boolean;
  lineHidden: boolean;
  notificationText?: string;
  notificationVisible: boolean;
  reaction?: ChatStageSpriteReaction | null;
  toolConfirmationShown: boolean;
  watchingNotice?: string;
}

/** Decides what the single mini avatar bubble shows: a line, a reaction, or a lasting notice. */
export function useMiniAvatarBubbleContent({
  canAdvance,
  dismissLine,
  hasInteractiveOptions,
  isSpeaking,
  isThinking,
  lineAvailable,
  lineHidden,
  notificationText,
  notificationVisible,
  reaction,
  toolConfirmationShown,
  watchingNotice,
}: UseMiniAvatarBubbleContentOptions) {
  const [closedReactionSeq, setClosedReactionSeq] = useState<number | null>(null);
  const reactionSeq = reaction?.seq ?? null;
  const reactionPlaying = useReactionTiming(reaction) !== null && reactionSeq !== closedReactionSeq;

  const lineOpen = lineAvailable && !lineHidden;
  const notificationShown = notificationVisible && Boolean(notificationText?.trim());
  const neededNow = toolConfirmationShown || hasInteractiveOptions || isThinking || notificationShown || lineOpen;
  // A reaction fills the bubble only while nothing else needs it.
  const reactionText = reactionPlaying && !neededNow && !isSpeaking && !canAdvance ? (reaction?.text.trim() ?? "") : "";
  const contentVisible = neededNow || Boolean(reactionText);

  // A lasting notice only fills an otherwise empty bubble: it must never cover what is being said.
  const noticeOnly = !contentVisible && Boolean(watchingNotice);

  const onDismiss = useCallback(() => {
    if (reactionText) {
      setClosedReactionSeq(reactionSeq);
    } else {
      dismissLine();
    }
  }, [dismissLine, reactionSeq, reactionText]);

  return {
    bubbleVisible: contentVisible || noticeOnly,
    lineOpen,
    notificationText: noticeOnly ? watchingNotice : notificationText,
    notificationVisible: noticeOnly || notificationVisible,
    onDismiss,
    reactionText,
  };
}
