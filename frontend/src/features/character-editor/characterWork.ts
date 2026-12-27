import type { QueryClient } from "@tanstack/react-query";

import type { Character } from "../../entities/config/types";
import { onPlatformModeChange } from "../../shared/platform/platform";
import type { VoiceRefRowDraft } from "./controllers/voiceReferenceValidation";

/** What has been typed in a character and is not known to be saved. */
export interface UnsavedCharacterEdits {
  /** What the server held when the draft was last in line with it; a field that differs from it is the user's. */
  base: Character;
  draft: Character;
  pronunciationText: string;
  /** What is on its way to the server now. */
  sent?: Partial<Character>;
}

/**
 * Something that changes a character on the server. A "save" and a "rename" send the whole character, with the model
 * that a "model" job changes.
 */
export interface CharacterJob {
  end: () => void;
  ended: Promise<void>;
  key: string;
  kind: "job" | "model" | "rename" | "save";
  /** The opening of the character page that it was started from. */
  page: object;
}

/** Hears of every save of a character, also of one from before the page was left and opened again. */
export interface CharacterSaveListener {
  /** `taken` is what the server holds since then; nothing when the save has failed. */
  onSettled: (character: Partial<Character>, taken: Partial<Character>) => void;
  onStarted: (key: string, character: Partial<Character>) => void;
}

/**
 * What is still going on for characters. It outlives the character page: whoever leaves the page while something
 * runs finds the typed text again, and the page opened next waits for what the former one has started.
 */
export interface CharacterWork {
  beginJob: (job: Omit<CharacterJob, "end" | "ended">) => () => void;
  edits: Map<string, UnsavedCharacterEdits>;
  getJobs: () => readonly CharacterJob[];
  settleSave: CharacterSaveListener["onSettled"];
  startSave: CharacterSaveListener["onStarted"];
  subscribeJobs: (listener: () => void) => () => void;
  subscribeSaves: (listener: CharacterSaveListener) => () => void;
  /** Voice reference rows that were left before the server had them, by character key and by the id of the row. */
  voiceRows: Map<string, Record<string, VoiceRefRowDraft>>;
}

function createCharacterWork(): CharacterWork {
  const edits = new Map<string, UnsavedCharacterEdits>();
  const jobListeners = new Set<() => void>();
  const saveListeners = new Set<CharacterSaveListener>();
  const voiceRows: CharacterWork["voiceRows"] = new Map();
  let jobs: readonly CharacterJob[] = [];
  const setJobs = (next: readonly CharacterJob[]) => {
    jobs = next;
    jobListeners.forEach((listener) => listener());
  };

  // The other computer has characters of its own, partly under the same ids.
  onPlatformModeChange(() => {
    edits.clear();
    voiceRows.clear();
    setJobs([]);
  });

  return {
    beginJob(started) {
      let resolveEnded = () => {};
      const job: CharacterJob = {
        ...started,
        end: () => {
          setJobs(jobs.filter((item) => item !== job));
          // Whoever waits looks again a moment later, when a save that was queued behind this one has begun.
          setTimeout(resolveEnded);
        },
        ended: new Promise<void>((resolve) => {
          resolveEnded = resolve;
        }),
      };
      setJobs([...jobs, job]);
      return job.end;
    },
    edits,
    getJobs: () => jobs,
    settleSave: (character, taken) => saveListeners.forEach((listener) => listener.onSettled(character, taken)),
    startSave: (key, character) => saveListeners.forEach((listener) => listener.onStarted(key, character)),
    subscribeJobs(listener) {
      jobListeners.add(listener);
      return () => void jobListeners.delete(listener);
    },
    subscribeSaves(listener) {
      saveListeners.add(listener);
      return () => void saveListeners.delete(listener);
    },
    voiceRows,
  };
}

const workByClient = new WeakMap<QueryClient, CharacterWork>();

/** The work on the characters that `queryClient` holds. */
export function characterWorkOf(queryClient: QueryClient): CharacterWork {
  const work = workByClient.get(queryClient) ?? createCharacterWork();
  workByClient.set(queryClient, work);
  return work;
}
