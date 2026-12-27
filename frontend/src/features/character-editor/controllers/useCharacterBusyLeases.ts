import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import type { QueryClient } from "@tanstack/react-query";

import type { SectionBusyLease, SectionBusyRegistry } from "../../../shared/ui";
import { characterWorkOf, type CharacterJob } from "../characterWork";

/** The section whose jobs change the model of a character. */
export const MODEL_SECTION_ID = "character-model-state";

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
    async (matches: (job: CharacterJob, index: number, jobs: readonly CharacterJob[]) => boolean) => {
      for (let running = work.getJobs().find(matches); running; running = work.getJobs().find(matches)) {
        await running.ended;
      }
    },
    [work],
  );

  /** Waits for every job of the character that goes, or went, by one of the keys. */
  const whenJobsEnd = useCallback((keys: string[]) => whenEnded((job) => keys.includes(job.key)), [whenEnded]);

  /**
   * Waits for the saves, renames and model jobs of a character before the whole of it is sent once more, since the
   * later one would undo what the other has changed. A rename gives the function that ends its own job: a rename that began after it,
   * on a page opened since, waits for this one, so the two must not wait for each other.
   */
  const whenSavesEnd = useCallback(
    (key: string, endRename?: () => void) =>
      whenEnded((job, index, jobs) => {
        if (job.key !== key || job.kind === "job") {
          return false;
        }
        return !endRename || job.kind !== "rename" || index < jobs.findIndex((item) => item.end === endRename);
      }),
    [whenEnded],
  );

  // What an earlier opening of the page has left running holds back the autosave as well.
  const formerPagesBusy = useSyncExternalStore(
    work.subscribeJobs,
    () => work.getJobs().filter((job) => job.page !== page && (job.key === openKey || job.key === openNameKey)).length,
  );

  const beginSectionBusy = useCallback(
    (sectionId: string, key = openKeyRef.current): SectionBusyLease => {
      // A save from before the page was opened again holds what the character was like before this job, too.
      const whenSaved = () => whenEnded((job) => job.key === key && job.kind === "save");
      if (key !== openKeyRef.current) {
        // That character has just been closed. As the work of a former page, the job holds back that one only.
        return { release: work.beginJob({ key, kind: "job", page: {} }), settled: Promise.resolve().then(whenSaved) };
      }
      const lease = beginRegistryBusy(sectionId);
      const endJob = beginCharacterJob(key, sectionId === MODEL_SECTION_ID ? "model" : "job");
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
        settled: lease.settled.then(whenSaved),
      };
    },
    [beginCharacterJob, beginRegistryBusy, whenEnded, work],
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
