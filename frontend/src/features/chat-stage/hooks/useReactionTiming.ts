import { useEffect, useState } from "react";

import type { ChatStageSpriteReaction } from "../state/types";

/** How far the current reaction has played, or null once its time is up. */
export function useReactionTiming(reaction?: ChatStageSpriteReaction | null): { elapsed: number } | null {
  const [timing, setTiming] = useState<{ elapsed: number; seq: number } | null>(null);

  useEffect(() => {
    const remaining = (reaction?.deadline ?? 0) - performance.now();
    if (!reaction?.text || remaining <= 0) {
      setTiming(null);
      return;
    }
    setTiming({
      elapsed: Math.max(0, reaction.durationMs - remaining),
      seq: reaction.seq,
    });
    const timer = window.setTimeout(() => setTiming(null), remaining);
    return () => window.clearTimeout(timer);
  }, [reaction?.deadline, reaction?.durationMs, reaction?.seq, reaction?.text]);

  return reaction?.text && timing?.seq === reaction.seq ? timing : null;
}
