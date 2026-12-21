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
  sessionId: string | undefined;
  toolConfirmationShown: boolean;
}

/** Decides what the single mini avatar bubble shows: a line, a notice, or a reaction. */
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
  sessionId,
  toolConfirmationShown,
}: UseMiniAvatarBubbleContentOptions) {
  const [closedReaction, setClosedReaction] = useState<string | null>(null);
  // Event numbers start over in every session, so a number alone does not name one reaction.
  const reactionKey = reaction ? `${sessionId}\0${reaction.seq}` : null;
  const reactionPlaying = useReactionTiming(reaction) !== null && reactionKey !== closedReaction;

  const lineOpen = lineAvailable && !lineHidden;
  const noticeText = (notificationVisible && notificationText?.trim()) || "";
  const neededNow = toolConfirmationShown || hasInteractiveOptions || isThinking || Boolean(noticeText) || lineOpen;
  // A reaction fills the bubble only while nothing else needs it.
  const reactionText = reactionPlaying && !neededNow && !isSpeaking && !canAdvance ? (reaction?.text.trim() ?? "") : "";

  const onDismiss = useCallback(() => {
    if (reactionText) {
      setClosedReaction(reactionKey);
    } else {
      dismissLine();
    }
  }, [dismissLine, reactionKey, reactionText]);

  return {
    bubbleVisible: neededNow || Boolean(reactionText),
    lineOpen,
    noticeText,
    onDismiss,
    reactionText,
  };
}
