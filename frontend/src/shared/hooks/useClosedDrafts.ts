import { useEffect, useMemo, useRef } from "react";

interface ClosedDraft<T> {
  draft: T;
  /** The page was not allowed to save it when it was closed, because something still worked on the item. */
  isWaiting: boolean;
}

interface OpenDraft<T> {
  draft: T;
  isBusy: boolean;
  key: string;
}

export interface ClosedDrafts<T> {
  /** Changes the text of a closed item along with what a job has written into it. */
  amend: (item: T, change: (draft: T) => T) => void;
  /** The item with the text that was typed in it last. */
  latest: (item: T) => T;
  /**
   * What the list has to show once a save of an item is answered, given its row from `before` and the one `listed`
   * now. What another reply has changed in the row meanwhile stays.
   */
  rowAfterSave: (saved: T, before: T | undefined, listed: T | undefined) => T;
  /** The item with the text that was typed in it last, for the page that looks after it from now on. */
  take: (item: T) => T;
  /** Runs a save of an item. Text that is the same as in the list does not count as saved before it has ended. */
  trackSave: <R>(key: string, save: () => Promise<R>) => Promise<R>;
}

interface ClosedDraftStore<T> extends ClosedDrafts<T> {
  close: (closed: OpenDraft<T>) => void;
  drafts: Map<string, ClosedDraft<T>>;
  hasSameText: (left: T, right: T) => boolean;
  keyOf: (item: T) => string;
  savingKeys: string[];
}

interface ClosedDraftSavingOptions<T> {
  isBusy: (item: T, key: string) => boolean;
  items: readonly T[];
  /** The item on the page; none while the page moves on to another one. */
  open: OpenDraft<T> | null;
  save: (item: T, key: string) => void;
}

/**
 * Text that was typed in items that are not open any more and that the list does not have yet. Without it an item
 * that is opened again before its save ends shows the old text, and the next save writes that back.
 * `keyOf` and `textOf` have to stay the same functions.
 */
export function useClosedDrafts<T extends object>(
  keyOf: (item: T) => string,
  textOf: (item: T) => Partial<T>,
): ClosedDraftStore<T> {
  const draftsRef = useRef<Map<string, ClosedDraft<T>>>(new Map());

  return useMemo(() => {
    const drafts = draftsRef.current;
    const savingKeys: string[] = [];
    const latest = (item: T) => {
      const closed = drafts.get(keyOf(item));
      return closed ? { ...item, ...textOf(closed.draft) } : item;
    };
    return {
      amend(item, change) {
        const closed = drafts.get(keyOf(item));
        if (closed) {
          closed.draft = change(closed.draft);
        }
      },
      close: ({ draft, isBusy, key }) => void drafts.set(key, { draft, isWaiting: isBusy }),
      drafts,
      hasSameText: (left, right) => JSON.stringify(textOf(left)) === JSON.stringify(textOf(right)),
      keyOf,
      latest,
      rowAfterSave(saved, before, listed) {
        if (!before || !listed || listed === before) {
          return saved;
        }
        const former = textOf(before);
        const present = textOf(listed);
        const text = textOf(saved);
        for (const field of Object.keys(text) as (keyof T)[]) {
          if (present[field] !== former[field]) {
            text[field] = present[field];
          }
        }
        return { ...saved, ...listed, ...text };
      },
      savingKeys,
      take(item) {
        const taken = latest(item);
        drafts.delete(keyOf(item));
        return taken;
      },
      async trackSave(key, save) {
        savingKeys.push(key);
        try {
          return await save();
        } finally {
          savingKeys.splice(savingKeys.indexOf(key), 1);
        }
      },
    };
  }, [keyOf, textOf]);
}

/** Takes over the open draft when the page leaves it, and saves what the page itself was not allowed to save. */
export function useClosedDraftSaving<T extends object>(
  closedDrafts: ClosedDraftStore<T>,
  { isBusy, items, open, save }: ClosedDraftSavingOptions<T>,
) {
  const { close, drafts, hasSameText, keyOf, latest, savingKeys } = closedDrafts;
  const openRef = useRef<OpenDraft<T> | null>(null);
  const openKey = open?.key;

  // Runs before the effect below puts the next item into the ref.
  useEffect(
    () => () => {
      if (openRef.current && openRef.current.key === openKey) {
        close(openRef.current);
      }
    },
    [close, openKey],
  );

  useEffect(() => {
    openRef.current = open;
    if (!drafts.size) {
      return;
    }
    const byKey = new Map(items.map((item) => [keyOf(item), item]));
    for (const [key, closed] of [...drafts]) {
      const item = byKey.get(key);
      const isSaved = item && hasSameText(closed.draft, item) && !savingKeys.includes(key);
      if (!item || key === openKey || isSaved) {
        drafts.delete(key);
      } else if (closed.isWaiting && !isBusy(item, key)) {
        closed.isWaiting = false;
        save(latest(item), key);
      }
    }
  });
}
