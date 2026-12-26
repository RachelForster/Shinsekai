import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import type { QueryClient } from "@tanstack/react-query";

import type { Character } from "../../../entities/config/types";
import { mergePronunciationText, mergeSavedCharacter } from "../characterDraftMerge";
import { pronunciationMapToText } from "../characterEditorUtils";
import { characterKey, characterNameKey, rememberSelection } from "../characterSelection";
import { characterWorkOf } from "../characterWork";
import type { UnsavedCharacterEditsStore } from "./useUnsavedCharacterEdits";

/** A newer row of the character list, and what the draft was in line with before it. */
interface NewerRow {
  base: Character;
  row: Character;
  sent?: Partial<Character>;
}

/** Where the open draft stands with the server. */
interface DraftBaseline {
  /** What the server held when the two were last alike; a field that differs from it is the user's. */
  base: Character;
  key: string;
  newer?: NewerRow;
  /** The row of the character list that the draft has taken in. */
  seen: Character;
  /** What is on its way to the server now. */
  sent?: Partial<Character>;
}

interface UseCharacterDraftSyncOptions {
  activeCharacterKeyRef: MutableRefObject<string>;
  autoSavePausedRef: MutableRefObject<boolean>;
  clearIdentityErrors: () => void;
  draft: Character;
  pronunciationText: string;
  queryClient: QueryClient;
  selected: Character | undefined;
  setDraft: Dispatch<SetStateAction<Character>>;
  setPronunciationText: Dispatch<SetStateAction<string>>;
  setSelectedName: Dispatch<SetStateAction<string>>;
  unsavedEdits: UnsavedCharacterEditsStore;
}

/**
 * Loads the selected character into the draft, and keeps the draft in step with the character list from then on:
 * whatever changes a row there, a reply or a newer list, reaches the draft of that character only, and leaves what
 * the user has typed and not saved yet. What is not saved when the character is closed goes to `unsavedEdits`, and
 * comes back from there when it is opened again.
 */
export function useCharacterDraftSync({
  activeCharacterKeyRef,
  autoSavePausedRef,
  clearIdentityErrors,
  draft,
  pronunciationText,
  queryClient,
  selected,
  setDraft,
  setPronunciationText,
  setSelectedName,
  unsavedEdits,
}: UseCharacterDraftSyncOptions) {
  const [syncedCharacterKey, setSyncedCharacterKey] = useState("");
  const [baseline, setBaseline] = useState<DraftBaseline | null>(null);
  const baselineRef = useRef(baseline);
  /** The open character's fields as they were last on the page, for the moment something else takes their place. */
  const openDraftRef = useRef<{ draft: Character; key: string; pronunciationText: string } | null>(null);
  const selectedKey = selected ? characterKey(selected) : "";

  const takeIn = useCallback(
    ({ base, row, sent }: NewerRow) => {
      setDraft((current) => mergeSavedCharacter(current, base, row, sent));
      setPronunciationText((current) => mergePronunciationText(current, base, row, sent));
    },
    [setDraft, setPronunciationText],
  );

  // Taken in while rendering, so that autosave never compares the newer row with the draft from before it.
  if (selected && syncedCharacterKey === selectedKey && baseline?.seen !== selected) {
    const known =
      baseline && (baseline.key === selectedKey || baseline.key === characterNameKey(selected)) ? baseline : null;
    const newer = known ? { base: known.base, row: selected, sent: known.sent } : undefined;
    setBaseline({ base: selected, key: selectedKey, newer, seen: selected, sent: known?.sent });
    if (newer) {
      takeIn(newer);
    }
  }
  baselineRef.current = baseline;

  // React forgets a change made while rendering when an earlier one of the draft was still waiting; once more is safe.
  const newer = baseline?.newer;
  useEffect(() => {
    if (newer && activeCharacterKeyRef.current === characterKey(newer.row)) {
      takeIn(newer);
    }
  }, [activeCharacterKeyRef, newer, takeIn]);

  /** Opens `character` in the draft; with `sent`, what was typed since that was sent to be saved stays. */
  const loadDraft = useCallback(
    (character: Character, sent?: Character) => {
      const key = characterKey(character);
      activeCharacterKeyRef.current = key;
      setSyncedCharacterKey(key);
      setBaseline({ base: character, key, seen: character });
      setDraft((current) => {
        const opened = structuredClone(character);
        if (!sent) {
          return opened;
        }
        return {
          ...mergeSavedCharacter(current, sent, opened),
          name: current.name.trim() === sent.name ? opened.name : current.name,
          sprite_prefix:
            current.sprite_prefix.trim() === sent.sprite_prefix ? opened.sprite_prefix : current.sprite_prefix,
        };
      });
      setPronunciationText((current) =>
        sent ? mergePronunciationText(current, sent, character) : pronunciationMapToText(character.pronunciation_map),
      );
      clearIdentityErrors();
    },
    [activeCharacterKeyRef, clearIdentityErrors, setDraft, setPronunciationText],
  );

  useEffect(() => {
    if (selectedKey && syncedCharacterKey === selectedKey) {
      openDraftRef.current = { draft, key: selectedKey, pronunciationText };
    }
  }, [draft, pronunciationText, selectedKey, syncedCharacterKey]);

  const closeDraft = useCallback(() => {
    const open = openDraftRef.current;
    const known = baselineRef.current;
    openDraftRef.current = null;
    if (open && known?.key === open.key) {
      const { key, ...fields } = open;
      // The character may have received its id since it was on the page.
      const openKey = activeCharacterKeyRef.current || key;
      unsavedEdits.keep(openKey, { ...fields, base: known.base, sent: known.sent }, autoSavePausedRef.current);
    }
  }, [activeCharacterKeyRef, autoSavePausedRef, unsavedEdits]);
  useEffect(() => closeDraft, [closeDraft]);

  useEffect(() => {
    if (!selected) {
      closeDraft();
      activeCharacterKeyRef.current = "";
      setSyncedCharacterKey("");
      return;
    }
    rememberSelection(selected);
    const key = characterKey(selected);
    if (activeCharacterKeyRef.current === key) {
      return;
    }
    if (activeCharacterKeyRef.current === characterNameKey(selected)) {
      // The open character has received its id; it is still the same one.
      activeCharacterKeyRef.current = key;
      setSyncedCharacterKey(key);
      return;
    }
    closeDraft();
    setSelectedName(selected.name);
    loadDraft(selected);
    const unsaved = unsavedEdits.take(selected);
    if (unsaved) {
      setBaseline({ base: unsaved.base, key, seen: selected, sent: unsaved.sent });
      setDraft(unsaved.draft);
      setPronunciationText(unsaved.pronunciationText);
    }
  }, [
    activeCharacterKeyRef,
    closeDraft,
    loadDraft,
    selected,
    setDraft,
    setPronunciationText,
    setSelectedName,
    unsavedEdits,
  ]);

  useEffect(
    () =>
      characterWorkOf(queryClient).subscribeSaves({
        onSettled: (character, taken) =>
          setBaseline((current) =>
            current?.sent === character
              ? { ...current, base: { ...current.base, ...taken }, sent: undefined }
              : current,
          ),
        onStarted: (key, character) =>
          setBaseline((current) => (current?.key === key ? { ...current, sent: character } : current)),
      }),
    [queryClient],
  );

  /** Runs a save of what was typed in a character, so that its reply is not taken for a change made elsewhere. */
  const trackSave = useCallback(
    async <T>(key: string, character: Partial<Character>, save: () => Promise<T>): Promise<T> => {
      // The name and the sprite prefix are only sent when the user confirms them: a field that shows the former one has
      // not been put back, and takes the new one like every other field.
      const { name: _omittedName, sprite_prefix: _omittedPrefix, ...sent } = character;
      unsavedEdits.startSave(key, sent);
      try {
        const saved = await save();
        unsavedEdits.settleSave(sent, sent);
        return saved;
      } catch (error) {
        unsavedEdits.settleSave(sent, {});
        throw error;
      }
    },
    [unsavedEdits],
  );

  /** For a row that the page has filled in itself: the server may not hold it, so the draft counts as changed. */
  const markUnconfirmedRow = useCallback((row: Character) => {
    setBaseline((current) => (current?.key === characterKey(row) ? { ...current, seen: row } : current));
  }, []);

  return { loadDraft, markUnconfirmedRow, setSyncedCharacterKey, syncedCharacterKey, trackSave };
}
