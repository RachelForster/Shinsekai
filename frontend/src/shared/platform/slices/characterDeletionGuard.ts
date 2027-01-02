import type { CharactersPlatform } from "./characterTypes";

type Storage = {
  /** Anything kept under the key counts as locked. */
  get: (key: string) => Promise<unknown>;
  set: (key: string, locked: boolean) => Promise<void>;
};

// Browser preview uses memory. Standalone supplies its private IndexedDB key space.
export function createDeletionGuard(storage?: Storage): CharactersPlatform["deletionGuard"] {
  const cache = new Map<string, boolean>();
  const store: Storage = storage ?? {
    get: async (key) => cache.get(key),
    set: async (key, locked) => {
      cache.set(key, locked);
    },
  };
  return async (id, action) => {
    const key = "character-deletion:" + id;
    if (action === "status") return { locked: Boolean(await store.get(key)), ok: true };
    if (!id) return { locked: false, ok: false };
    await store.set(key, action === "lock");
    return { locked: action === "lock", ok: true };
  };
}
