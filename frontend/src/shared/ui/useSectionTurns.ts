import { useCallback, useRef, type MutableRefObject } from "react";

import type { SectionBusyLease } from "./PageSectionHost";

/**
 * Leases for work that adds or removes files of the open item: it starts after such work of the same section and item
 * that was started before it, because a delete changes which rows an upload has to send. Work of other items does not
 * wait. The `scope` of a mutation cannot do this: work that waits is never sent when the scope changes along with the
 * open item.
 */
export function useSectionTurns(
  beginSectionBusy: (sectionId: string) => SectionBusyLease,
  openKeyRef: MutableRefObject<string>,
) {
  const lastTurnsRef = useRef<Map<string, Promise<void>>>(new Map());

  return useCallback(
    (sectionId: string): SectionBusyLease => {
      const key = `${sectionId}:${openKeyRef.current}`;
      const before = lastTurnsRef.current.get(key);
      const lease = beginSectionBusy(sectionId);
      let endTurn = () => {};
      lastTurnsRef.current.set(
        key,
        new Promise((resolve) => {
          endTurn = resolve;
        }),
      );
      return {
        release: () => {
          lease.release();
          endTurn();
        },
        settled: Promise.all([lease.settled, before]).then(() => undefined),
      };
    },
    [beginSectionBusy, openKeyRef],
  );
}
