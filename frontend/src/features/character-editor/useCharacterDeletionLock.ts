import { useEffect, useState } from "react";

import { characterDeletionGuard } from "../../entities/character/repository";
import { notifyCharacterLockChanged, subscribeCharacterLockChanged } from "./characterLockSync";

export interface CharacterDeletionLock {
  /** The last reading or change of the lock did not work. */
  failed: boolean;
  /** null: not read yet. Deleting and restoring stay off until the lock is known to be open. */
  locked: boolean | null;
  saving: boolean;
  /** Locks or unlocks; reads the state again when it is not known. */
  toggle: () => Promise<void>;
}

/** The lock that keeps one saved character from being deleted by accident. */
export function useCharacterDeletionLock(characterId?: string | null): CharacterDeletionLock {
  const [locked, setLocked] = useState<boolean | null>(characterId ? null : false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!characterId) return;
    let alive = true;
    setFailed(false);
    void characterDeletionGuard(characterId, "status")
      .then((status) => {
        if (alive) setLocked(status.locked);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [characterId, retry]);

  useEffect(() => {
    if (!characterId) return;
    return subscribeCharacterLockChanged((changedId, nextLocked) => {
      if (changedId === characterId) {
        setLocked(nextLocked);
        setFailed(false);
      }
    });
  }, [characterId]);

  const toggle = async () => {
    if (!characterId || saving) return;
    if (locked === null) {
      setRetry((value) => value + 1);
      return;
    }
    setSaving(true);
    setFailed(false);
    try {
      const result = await characterDeletionGuard(characterId, locked ? "unlock" : "lock");
      setLocked(result.locked);
      setFailed(!result.ok);
      if (result.ok) {
        notifyCharacterLockChanged(characterId, result.locked);
      }
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  return { failed, locked, saving, toggle };
}
