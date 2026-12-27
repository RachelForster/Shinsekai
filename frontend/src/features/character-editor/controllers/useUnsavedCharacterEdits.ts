import { useMemo, type MutableRefObject } from "react";
import type { QueryClient } from "@tanstack/react-query";

import type { Character } from "../../../entities/config/types";
import { findCatalogCharacter } from "../characterCatalogCache";
import { mergePronunciationText, mergeSavedCharacter } from "../characterDraftMerge";
import {
  buildCommittedCharacterPayload,
  pronunciationTextToMap,
  serializeCharacterNonIdentity,
  unsavedVoiceLines,
} from "../characterEditorUtils";
import { characterKey, characterNameKey } from "../characterSelection";
import { characterWorkOf, type UnsavedCharacterEdits } from "../characterWork";
import type { CharacterSavePayload } from "./useCharacterAutoSave";

export interface UnsavedCharacterEditsStore {
  /** Changes the text of a closed character along with what a job has written into it. */
  amend: (key: string, changes: Partial<Character>) => void;
  /** Gives up what was typed in a character. */
  forget: (character: Pick<Character, "id" | "name">) => void;
  /**
   * Takes over from the page when it opens something else. While `paused`, the page had not been allowed to save the
   * character yet; it is saved from here as soon as nothing works on it any more.
   */
  keep: (key: string, edits: UnsavedCharacterEdits, paused: boolean) => void;
  settleSave: (character: Partial<Character>, taken: Partial<Character>) => void;
  startSave: (key: string, character: Partial<Character>) => void;
  /** Hands the edits back, on top of the character's current `row`, when it is opened again. */
  take: (row: Character) => UnsavedCharacterEdits | undefined;
}

interface UseUnsavedCharacterEditsOptions {
  queryClient: QueryClient;
  saveClosedCharacterRef: MutableRefObject<(key: string, payload: CharacterSavePayload) => void>;
  whenJobsEnd: (keys: string[]) => Promise<void>;
}

function committedCharacter({ draft, pronunciationText }: UnsavedCharacterEdits, row: Character): Character {
  return buildCommittedCharacterPayload(draft, pronunciationTextToMap(pronunciationText), row);
}

/** Whether the server has everything that is saved with the character. */
function areFieldsSaved({ base, draft, pronunciationText, sent }: UnsavedCharacterEdits): boolean {
  const typed = serializeCharacterNonIdentity(draft, pronunciationTextToMap(pronunciationText));
  return !sent && typed === serializeCharacterNonIdentity(base);
}

function isSaved(edits: UnsavedCharacterEdits): boolean {
  return areFieldsSaved(edits) && !unsavedVoiceLines(edits.draft, edits.base).length;
}

function editsOnRow(edits: UnsavedCharacterEdits, row: Character): UnsavedCharacterEdits {
  const merged = {
    ...edits,
    draft: mergeSavedCharacter(edits.draft, edits.base, row, edits.sent),
    pronunciationText: mergePronunciationText(edits.pronunciationText, edits.base, row, edits.sent),
  };
  const { sprites } = merged.draft;
  return { ...merged, base: row, draft: { ...structuredClone(row), ...committedCharacter(merged, row), sprites } };
}

/** Keeps what was typed in characters that are not open any more, until the server has it. */
export function useUnsavedCharacterEdits({
  queryClient,
  saveClosedCharacterRef,
  whenJobsEnd,
}: UseUnsavedCharacterEditsOptions): UnsavedCharacterEditsStore {
  return useMemo(() => {
    const work = characterWorkOf(queryClient);
    const { edits, voiceRows } = work;

    const isWorkedOn = (key: string, { base }: UnsavedCharacterEdits) =>
      work.getJobs().some((job) => job.key === key || job.key === characterNameKey(base));

    /** Decides only then whether the text is saved: a save that still waits may send another one. */
    const saveWhenJobsEnd = async (key: string, kept: UnsavedCharacterEdits) => {
      do {
        await whenJobsEnd([key, characterNameKey(kept.base)]);
        // The sections close right after the page, and may still send a voice line then.
      } while (isWorkedOn(key, kept));
      if (edits.get(key) !== kept) {
        return;
      }
      const row = findCatalogCharacter(queryClient, key);
      const current = row && editsOnRow(kept, row);
      if (!row || !current || isSaved(current)) {
        edits.delete(key);
        return;
      }
      edits.set(key, current);
      if (!areFieldsSaved(current)) {
        saveClosedCharacterRef.current(key, { character: committedCharacter(current, row), originalName: row.name });
      }
    };

    return {
      amend(key, changes) {
        const kept = edits.get(key);
        if (kept) {
          kept.draft = { ...kept.draft, ...changes };
        }
      },
      forget(character) {
        for (const key of [characterKey(character), characterNameKey(character)]) {
          edits.delete(key);
          voiceRows.delete(key);
        }
      },
      keep(key, kept, paused) {
        // A character that is not listed any more has been deleted, and its text with it.
        if ((isSaved(kept) && !isWorkedOn(key, kept)) || !findCatalogCharacter(queryClient, key)) {
          return;
        }
        edits.set(key, kept);
        if (paused || areFieldsSaved(kept)) {
          void saveWhenJobsEnd(key, kept);
        }
      },
      settleSave(character, taken) {
        work.settleSave(character, taken);
        const [key, kept] = [...edits].find(([, item]) => item.sent === character) ?? [];
        if (!key || !kept) {
          return;
        }
        kept.base = { ...kept.base, ...taken };
        kept.sent = undefined;
        // Also for what was typed after that save began: the save of a voice line drops one that waited for its turn.
        if (Object.keys(taken).length || areFieldsSaved(kept)) {
          void saveWhenJobsEnd(key, kept);
        }
      },
      startSave(key, character) {
        work.startSave(key, character);
        const kept = edits.get(key);
        if (kept) {
          kept.sent = character;
        }
      },
      take(row) {
        const key = [characterKey(row), characterNameKey(row)].find((item) => edits.has(item));
        const kept = key && edits.get(key);
        if (!key || !kept) {
          return undefined;
        }
        edits.delete(key);
        const current = editsOnRow(kept, row);
        // Kept only for a job: the character is opened as it is stored.
        return isSaved(current) ? undefined : current;
      },
    };
  }, [queryClient, saveClosedCharacterRef, whenJobsEnd]);
}
