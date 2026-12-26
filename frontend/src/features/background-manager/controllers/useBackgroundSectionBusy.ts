import { useCallback, useRef, useState, type MutableRefObject } from "react";

import type { Background } from "../../../entities/config/types";
import { useSectionBusyRegistry, useSectionTurns } from "../../../shared/ui";
import { backgroundKey } from "../backgroundUtils";

interface UseBackgroundSectionBusyOptions {
  activeBackgroundKeyRef: MutableRefObject<string>;
  currentBackgroundName: string;
  discardAutoSaveRef: MutableRefObject<(targetKey?: string) => Promise<void>>;
  openBackgroundNameRef: MutableRefObject<string>;
  selectedBackgroundKey: string;
}

/** Work that still runs counts as busy only for the group it changes. */
export function useBackgroundSectionBusy({
  activeBackgroundKeyRef,
  currentBackgroundName,
  discardAutoSaveRef,
  openBackgroundNameRef,
  selectedBackgroundKey,
}: UseBackgroundSectionBusyOptions) {
  const closedGroupKeyRef = useRef<string>();
  const registry = useSectionBusyRegistry({
    onBeforeBusy: () => discardAutoSaveRef.current(closedGroupKeyRef.current),
  });
  const { beginSectionBusy: beginLease, busyCount, resumeRevision, setSectionBusy } = registry;
  const [leases, setLeases] = useState<readonly { key: string; name: string }[]>([]);

  const beginSectionBusy = useCallback(
    (sectionId: string, group?: Background) => {
      const started = group
        ? { key: backgroundKey(group), name: group.name }
        : { key: activeBackgroundKeyRef.current, name: openBackgroundNameRef.current };
      closedGroupKeyRef.current = group && started.key;
      const lease = beginLease(sectionId);
      closedGroupKeyRef.current = undefined;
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

  const beginSectionTurn = useSectionTurns(beginSectionBusy, activeBackgroundKeyRef);

  // The rest of the count is dialogs, which always belong to the open group.
  const hasOpenDialog = busyCount > leases.length;
  // The name counts too, because the first save of an old group can give it an id.
  const hasRunningWork = (groupKey: string, groupName: string) =>
    leases.some(({ key, name }) => key === groupKey || name === groupName);

  return {
    beginSectionBusy,
    beginSectionTurn,
    hasRunningWork,
    isSectionBusy: hasOpenDialog || hasRunningWork(selectedBackgroundKey, currentBackgroundName),
    resumeRevision,
    setSectionBusy,
  };
}
