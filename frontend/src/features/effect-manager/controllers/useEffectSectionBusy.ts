import { useCallback, useState, type MutableRefObject } from "react";

import { useSectionBusyRegistry, useSectionTurns } from "../../../shared/ui";

interface UseEffectSectionBusyOptions {
  activeEffectKeyRef: MutableRefObject<string>;
  currentEffectName: string;
  discardAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  openEffectNameRef: MutableRefObject<string>;
  selectedEffectKey: string;
}

/** An upload or a delete that still runs counts as busy only for the scheme it was started in. */
export function useEffectSectionBusy({
  activeEffectKeyRef,
  currentEffectName,
  discardAutoSaveRef,
  openEffectNameRef,
  selectedEffectKey,
}: UseEffectSectionBusyOptions) {
  const { beginSectionBusy: beginLease, resumeRevision } = useSectionBusyRegistry({
    onBeforeBusy: () => discardAutoSaveRef.current(),
  });
  const [leases, setLeases] = useState<readonly { key: string; name: string }[]>([]);

  const beginSectionBusy = useCallback(
    (sectionId: string) => {
      const started = { key: activeEffectKeyRef.current, name: openEffectNameRef.current };
      const lease = beginLease(sectionId);
      setLeases((current) => [...current, started]);
      return {
        ...lease,
        release: () => {
          lease.release();
          setLeases((current) => current.filter((item) => item !== started));
        },
      };
    },
    [activeEffectKeyRef, beginLease, openEffectNameRef],
  );

  const beginSectionTurn = useSectionTurns(beginSectionBusy, activeEffectKeyRef);

  // The name counts too, because the first save of an old scheme can give it an id.
  const hasRunningWork = (schemeKey: string, schemeName: string) =>
    leases.some(({ key, name }) => key === schemeKey || name === schemeName);

  return {
    beginSectionBusy,
    beginSectionTurn,
    hasRunningWork,
    isSectionBusy: hasRunningWork(selectedEffectKey, currentEffectName),
    resumeRevision,
  };
}
