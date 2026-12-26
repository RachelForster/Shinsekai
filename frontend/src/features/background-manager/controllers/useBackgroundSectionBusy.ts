import { useCallback, useState, type MutableRefObject } from "react";

import { useSectionBusyRegistry } from "../../../shared/ui";

interface UseBackgroundSectionBusyOptions {
  activeBackgroundKeyRef: MutableRefObject<string>;
  currentBackgroundName: string;
  discardAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  openBackgroundNameRef: MutableRefObject<string>;
  selectedBackgroundKey: string;
}

/** An upload or a delete that still runs counts as busy only for the group it was started in. */
export function useBackgroundSectionBusy({
  activeBackgroundKeyRef,
  currentBackgroundName,
  discardAutoSaveRef,
  openBackgroundNameRef,
  selectedBackgroundKey,
}: UseBackgroundSectionBusyOptions) {
  const registry = useSectionBusyRegistry({ onBeforeBusy: () => discardAutoSaveRef.current() });
  const { beginSectionBusy: beginLease, busyCount, resumeRevision, setSectionBusy } = registry;
  const [leases, setLeases] = useState<readonly { key: string; name: string }[]>([]);

  const beginSectionBusy = useCallback(
    (sectionId: string) => {
      const started = { key: activeBackgroundKeyRef.current, name: openBackgroundNameRef.current };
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
    [activeBackgroundKeyRef, beginLease, openBackgroundNameRef],
  );

  // The rest of the count is dialogs, which always belong to the open group.
  const hasOpenDialog = busyCount > leases.length;
  // The name counts too, because the first save of an old group can give it an id.
  const hasRunningWork = (groupKey: string, groupName: string) =>
    leases.some(({ key, name }) => key === groupKey || name === groupName);

  return {
    beginSectionBusy,
    hasRunningWork,
    isSectionBusy: hasOpenDialog || hasRunningWork(selectedBackgroundKey, currentBackgroundName),
    resumeRevision,
    setSectionBusy,
  };
}
