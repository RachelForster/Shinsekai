import type { CharactersPlatform } from "./characterTypes";

export type DeletionProof = { salt: number[]; digest: number[] };
type Stored = DeletionProof | null | undefined;
type Storage = {
  get: (key: string) => Promise<Stored>;
  /** Stores ``next`` only if ``seen`` is still what is kept, as one step; says whether it did. */
  replace: (key: string, seen: DeletionProof | null, next: DeletionProof | null) => Promise<boolean>;
};

export const sameDeletionProof = (first: Stored, second: Stored) =>
  first && second
    ? String(first.salt) === String(second.salt) && String(first.digest) === String(second.digest)
    : !first && !second;

async function derive(password: string, salt: number[]) {
  const encoder = new TextEncoder();
  const material = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  return Array.from(
    new Uint8Array(
      await crypto.subtle.deriveBits(
        { name: "PBKDF2", hash: "SHA-256", iterations: 600000, salt: new Uint8Array(salt) },
        material,
        256,
      ),
    ),
  );
}

// Browser preview uses memory. Standalone supplies its private IndexedDB key space.
export function createDeletionGuard(storage?: Storage): CharactersPlatform["deletionGuard"] {
  const cache = new Map<string, DeletionProof | null>();
  const store: Storage = storage ?? {
    get: async (key) => cache.get(key),
    replace: async (key, seen, next) => {
      if (!sameDeletionProof(cache.get(key), seen)) return false;
      cache.set(key, next);
      return true;
    },
  };
  let pending = Promise.resolve();
  return (id, action, password = "") => {
    const result = pending.then(async () => {
      const key = "character-deletion:" + id;
      const proof = (await store.get(key)) ?? null;
      const locked = Boolean(proof);
      if (action === "status") return { locked, ok: true };
      if (!id || !password.trim() || password.length > 128 || locked === (action === "lock"))
        return { locked, ok: false };
      let next: DeletionProof | null = null;
      if (proof) {
        const check = await derive(password, proof.salt);
        if (proof.digest.length !== check.length || check.reduce((diff, v, i) => diff | (v ^ proof.digest[i]), 0) !== 0)
          return { locked: true, ok: false };
      } else {
        const salt = Array.from(crypto.getRandomValues(new Uint8Array(16)));
        next = { salt, digest: await derive(password, salt) };
      }
      // Another tab may have locked or unlocked while the password was worked out: then nothing is
      // written here, and the caller is told how things stand now.
      if (!(await store.replace(key, proof, next))) return { locked: Boolean(await store.get(key)), ok: false };
      return { locked: !locked, ok: true };
    });
    pending = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
}
