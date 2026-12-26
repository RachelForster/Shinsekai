import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import type { QueryClient } from "@tanstack/react-query";

import type { SectionBusyLease, SectionBusyRegistry } from "../../../shared/ui";
import { characterWorkOf, type CharacterJob } from "../characterWork";

/**
 * Jobs that change a character hold back the autosave of that character only: one that still runs for another
 * character must not keep what is typed here from being saved.
 */
export function useCharacterBusyLeases(
  registry: SectionBusyRegistry,
  queryClient: QueryClient,
  openKey: string,
  openNameKey: string,
) {
  const { beginSectionBusy: beginRegistryBusy, busyCount } = registry;
  const [leaseKeys, setLeaseKeys] = useState<string[]>([]);
  const openKeyRef = useRef(openKey);
  openKeyRef.current = openKey;
  const [page] = useState(() => ({}));
  const work = characterWorkOf(queryClient);

  /** Counts something that works on a character as a job of it, until the returned function is called. */
  const beginCharacterJob = useCallback(
    (key: string, kind: CharacterJob["kind"] = "job") => work.beginJob({ key, kind, page }),
    [page, work],
  );

  const whenEnded = useCallback(
    async (matches: (job: CharacterJob) => boolean) => {
      for (let running = work.getJobs().find(matches); running; running = work.getJobs().find(matches)) {
        await running.ended;
      }
    },
    [work],
  );

  /** Waits for every job of the character that goes, or went, by one of the keys. */
  const whenJobsEnd = useCallback((keys: string[]) => whenEnded((job) => keys.includes(job.key)), [whenEnded]);

  /**
   * Waits for the saves of a character before the whole of it is sent once more, since the later one would undo what
   * the other has changed; with `fromFormerPages`, only for those from before the page was opened again.
   */
  const whenSavesEnd = useCallback(
    (key: string, { fromFormerPages = false } = {}) =>
      whenEnded((job) => job.key === key && job.kind === "save" && !(fromFormerPages && job.page === page)),
    [page, whenEnded],
  );

  // What an earlier opening of the page has left running holds back the autosave as well.
  const formerPagesBusy = useSyncExternalStore(
    work.subscribeJobs,
    () => work.getJobs().filter((job) => job.page !== page && (job.key === openKey || job.key === openNameKey)).length,
  );

  const beginSectionBusy = useCallback(
    (sectionId: string): SectionBusyLease => {
      const key = openKeyRef.current;
      const lease = beginRegistryBusy(sectionId);
      const endJob = beginCharacterJob(key);
      let released = false;
      setLeaseKeys((current) => [...current, key]);
      return {
        release: () => {
          if (released) {
            return;
          }
          released = true;
          setLeaseKeys((current) => {
            const index = current.indexOf(key);
            return current.filter((_, position) => position !== index);
          });
          lease.release();
          endJob();
        },
        settled: lease.settled,
      };
    },
    [beginCharacterJob, beginRegistryBusy],
  );

  const busyElsewhere = leaseKeys.filter((key) => key !== openKey && key !== openNameKey).length;
  return {
    beginCharacterJob,
    beginSectionBusy,
    busyHere: Math.max(0, busyCount - busyElsewhere) + formerPagesBusy,
    whenJobsEnd,
    whenSavesEnd,
  };
}
