import { useEffect, useRef, type UIEvent } from "react";

/** Scrolled up by more than this, the reader is looking at something and the log stays put. */
const FOLLOW_DISTANCE = 60;

/** Keeps a growing log at its end as long as the reader is there. `version` changes when it grows. */
export function useFollowScroll(version: string) {
  const ref = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    if (follow.current && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [version]);
  const onScroll = ({ currentTarget: log }: UIEvent<HTMLDivElement>) => {
    follow.current = log.scrollHeight - log.scrollTop - log.clientHeight < FOLLOW_DISTANCE;
  };
  return { onScroll, ref };
}
