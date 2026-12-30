import { useEffect, useState } from "react";

import { listCharacterDeletionLocks } from "../../../entities/character/repository";
import type { Character } from "../../../entities/config/types";
import { subscribeCharacterLockChanged } from "../characterLockSync";

/** The ids of the listed characters that are locked against deletion. A failed read counts as not locked. */
export function useLockedCharacterIds(characters: Character[]): ReadonlySet<string> {
  const [lockedIds, setLockedIds] = useState<ReadonlySet<string>>(() => new Set());
  const idsKey = characters
    .map((character) => character.id ?? "")
    .filter(Boolean)
    .join("\n");

  useEffect(() => {
    let alive = true;
    void listCharacterDeletionLocks(idsKey ? idsKey.split("\n") : []).then(
      (locks) => {
        if (alive) {
          setLockedIds(new Set(Object.keys(locks).filter((id) => locks[id])));
        }
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [idsKey]);

  useEffect(
    () =>
      subscribeCharacterLockChanged((id, locked) => {
        setLockedIds((current) => {
          const next = new Set(current);
          if (locked) {
            next.add(id);
          } else {
            next.delete(id);
          }
          return next;
        });
      }),
    [],
  );

  return lockedIds;
}
