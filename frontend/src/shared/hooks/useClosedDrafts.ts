import { useEffect, useMemo, useRef } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";

import { onPlatformModeChange } from "../platform/platform";

interface ClosedDraft<T> {
  draft: T;
  /** The page is not allowed to save it yet, because something still works on the item. */
  isWaiting: boolean;
}

interface OpenDraft<T> {
  /** Changes the draft on the page. */
  change: (change: (draft: T) => T) => void;
  draft: T;
  isBusy: boolean;
  key: string;
}

export interface ClosedDrafts<T> {
  /**
   * Changes the draft of an item along with what a job has written into it, for a page that does not have the item open
   * any more: it is closed, or the page was left and opened again before the job ended.
   */
  amend: (item: T, change: (draft: T) => T) => void;
  /** Drops the text that was typed in an item, because another one has come in its place. */
  forget: (item: T) => void;
  /** The item with the text that was typed in it last. */
  latest: (item: T) => T;
  /**
   * What the list has to show once a save of an item is answered, given its row from `before` and the one `listed`
   * now. What another reply has changed in the row meanwhile stays.
   */
  rowAfterSave: (saved: T, before: T | undefined, listed: T | undefined) => T;
  /**
   * The item with the text that was typed in it last, for the page that looks after it from now on. The text is dropped
   * only once the page shows it, because React may run the effect that takes it twice.
   */
  take: (item: T) => T;
  /** Runs a save of an item. Text that is the same as in the list does not count as saved before it has ended. */
  trackSave: <R>(key: string, save: () => Promise<R>) => Promise<R>;
}

interface ClosedDraftStore<T> extends ClosedDrafts<T> {
  close: (closed: OpenDraft<T>) => void;
  drafts: Map<string, ClosedDraft<T>>;
  hasSameText: (left: T, right: T) => boolean;
  keyOf: (item: T) => string;
  /** The item on the page that is shown now. */
  openRef: { current: OpenDraft<T> | null };
  savingKeys: string[];
  /** Waits for the saves that are running. */
  whenSaved: () => Promise<void>;
}

interface ClosedDraftSavingOptions<T> {
  /** The items as the list has them now, also after the page was left. */
  getItems: () => readonly T[];
  isBusy: (item: T, key: string) => boolean;
  items: readonly T[];
  /** The item on the page; none while the page moves on to another one. */
  open: OpenDraft<T> | null;
  save: (item: T, key: string) => void;
}

function createClosedDraftStore<T extends object>(
  keyOf: (item: T) => string,
  textOf: (item: T) => Partial<T>,
): ClosedDraftStore<T> {
  const drafts = new Map<string, ClosedDraft<T>>();
  const openRef: ClosedDraftStore<T>["openRef"] = { current: null };
  const savingKeys: string[] = [];
  const saves = new Set<Promise<unknown>>();
  const latest = (item: T) => {
    const closed = drafts.get(keyOf(item));
    return closed ? { ...item, ...textOf(closed.draft) } : item;
  };
  // The other computer has items of its own, partly under the same names.
  onPlatformModeChange(() => drafts.clear());
  return {
    amend(item, change) {
      const key = keyOf(item);
      const closed = drafts.get(key);
      if (closed) {
        closed.draft = change(closed.draft);
      } else if (openRef.current?.key === key) {
        openRef.current.change(change);
      }
    },
    close: ({ draft, isBusy, key }) => void drafts.set(key, { draft, isWaiting: isBusy }),
    drafts,
    forget: (item) => void drafts.delete(keyOf(item)),
    hasSameText: (left, right) => JSON.stringify(textOf(left)) === JSON.stringify(textOf(right)),
    keyOf,
    latest,
    openRef,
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
      const closed = drafts.get(keyOf(item));
      if (closed) {
        closed.isWaiting = false;
      }
      return latest(item);
    },
    async trackSave(key, save) {
      savingKeys.push(key);
      const running = save();
      saves.add(running);
      try {
        return await running;
      } finally {
        saves.delete(running);
        savingKeys.splice(savingKeys.indexOf(key), 1);
      }
    },
    async whenSaved() {
      while (saves.size) {
        await Promise.allSettled(saves);
      }
    },
  };
}

const storesByClient = new WeakMap<QueryClient, Map<unknown, unknown>>();

/**
 * Text that was typed in items that are not open any more and that the list does not have yet. Without it an item
 * that is opened again before its save ends shows the old text, and the next save writes that back. It outlives the
 * page, because an upload or a save may end after the page was left.
 * `keyOf` and `textOf` have to stay the same functions.
 */
export function useClosedDrafts<T extends object>(
  keyOf: (item: T) => string,
  textOf: (item: T) => Partial<T>,
): ClosedDraftStore<T> {
  const queryClient = useQueryClient();
  return useMemo(() => {
    const stores = storesByClient.get(queryClient) ?? new Map<unknown, unknown>();
    storesByClient.set(queryClient, stores);
    const store = (stores.get(keyOf) as ClosedDraftStore<T> | undefined) ?? createClosedDraftStore(keyOf, textOf);
    stores.set(keyOf, store);
    return store;
  }, [keyOf, queryClient, textOf]);
}

/** Waits until nothing that was started with `useMutation` runs any more, such as an upload. */
function whenMutationsEnd(queryClient: QueryClient): Promise<void> {
  const cache = queryClient.getMutationCache();
  const isRunning = () => cache.findAll({ status: "pending" }).length > 0;
  return new Promise((resolve) => {
    if (!isRunning()) {
      resolve();
      return;
    }
    const unsubscribe = cache.subscribe(() => {
      if (!isRunning()) {
        unsubscribe();
        resolve();
      }
    });
  });
}

/** Takes over the open draft when the page leaves it, and saves what the page itself was not allowed to save. */
export function useClosedDraftSaving<T extends object>(
  closedDrafts: ClosedDraftStore<T>,
  { getItems, isBusy, items, open, save }: ClosedDraftSavingOptions<T>,
) {
  const queryClient = useQueryClient();
  const { close, drafts, hasSameText, keyOf, latest, openRef, savingKeys, whenSaved } = closedDrafts;
  const openKey = open?.key;

  // Runs before the effect below puts the next item into the ref.
  useEffect(
    () => () => {
      if (openRef.current && openRef.current.key === openKey) {
        close(openRef.current);
        openRef.current = null;
      }
    },
    [close, openKey, openRef],
  );

  // The page itself is gone after this: text that still waits is saved once the work it waits for has ended.
  const leaveRef = useRef(async () => {});
  leaveRef.current = async () => {
    const listed = (key: string) => getItems().find((item) => keyOf(item) === key);
    const left = [...drafts];
    await whenMutationsEnd(queryClient);
    await whenSaved();
    for (const [key, closed] of left) {
      // Otherwise the page is open again and looks after it.
      if (drafts.get(key) === closed) {
        const item = listed(key);
        if (closed.isWaiting && item && !hasSameText(closed.draft, item)) {
          closed.isWaiting = false;
          save(latest(item), key);
        }
      }
    }
    await whenSaved();
    for (const [key, closed] of left) {
      if (drafts.get(key) === closed) {
        drafts.delete(key);
      }
    }
  };
  useEffect(() => () => void leaveRef.current(), []);

  useEffect(() => {
    openRef.current = open;
    if (!drafts.size) {
      return;
    }
    const byKey = new Map(items.map((item) => [keyOf(item), item]));
    for (const [key, closed] of [...drafts]) {
      const item = byKey.get(key);
      if (!item || key === openKey) {
        drafts.delete(key);
      } else if (isBusy(item, key)) {
        // Also when the list has the same text: the running work may be about to write another one into it.
        closed.isWaiting = true;
      } else if (hasSameText(closed.draft, item) && !savingKeys.includes(key)) {
        drafts.delete(key);
      } else if (closed.isWaiting) {
        closed.isWaiting = false;
        save(latest(item), key);
      }
    }
  });
}
