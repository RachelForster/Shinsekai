import type { CSSProperties } from "react";

import { useReactionTiming } from "../hooks/useReactionTiming";
import {
  CHAT_STAGE_SPRITE_SLOT_COUNT,
  chatStageSpriteAxisCenter,
  chatStageSpriteCharacterName,
} from "../state/sprites";
import type { ChatStageSprite, ChatStageSpriteReaction } from "../state/types";

export function ReactionBubble({
  hidden = false,
  reaction,
  slotCount = CHAT_STAGE_SPRITE_SLOT_COUNT,
  sprites,
}: {
  hidden?: boolean;
  reaction?: ChatStageSpriteReaction | null;
  slotCount?: number;
  sprites: readonly ChatStageSprite[];
}) {
  const timing = useReactionTiming(reaction);

  if (hidden || !reaction || !timing) {
    return null;
  }

  const targetName = reaction.characterName.trim();
  const matchedIndex = targetName
    ? sprites.findIndex((sprite) => chatStageSpriteCharacterName(sprite) === targetName)
    : -1;
  const fallbackIndex = matchedIndex >= 0 ? matchedIndex : sprites.length === 1 ? 0 : -1;
  const targetSprite = fallbackIndex >= 0 ? sprites[fallbackIndex] : undefined;
  const axisCenter = targetSprite ? chatStageSpriteAxisCenter(sprites, targetSprite, fallbackIndex, slotCount) : 50;
  const spriteOffsetX = targetSprite?.x ?? 0;
  const showSpeakerBadge = Boolean(targetName) && sprites.length > 1;

  return (
    <aside
      aria-live="polite"
      className="sprite-reaction-bubble"
      data-chat-stage-reaction="true"
      key={reaction.seq}
      role="status"
      style={
        {
          "--reaction-axis-center": `${axisCenter}%`,
          "--reaction-offset-x": `${spriteOffsetX}px`,
          animationDelay: `-${timing.elapsed}ms`,
          animationDuration: `${reaction.durationMs}ms`,
        } as CSSProperties
      }
    >
      {showSpeakerBadge ? <span className="sprite-reaction-bubble__speaker">{targetName}</span> : null}
      <span className="sprite-reaction-bubble__text">{reaction.text}</span>
    </aside>
  );
}
