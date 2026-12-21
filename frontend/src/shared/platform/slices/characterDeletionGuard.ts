import type { CharactersPlatform } from "./characterTypes";

export type DeletionProof = { salt: number[]; digest: number[] };
type Storage = {
  get: (key: string) => Promise<DeletionProof | null | undefined>;
  set: (key: string, proof: DeletionProof | null) => Promise<void>;
};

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
  const store = storage ?? {
    get: async (key: string) => cache.get(key),
    set: async (key: string, value: DeletionProof | null) => {
      cache.set(key, value);
    },
  };
  let pending = Promise.resolve();
  return (id, action, password = "") => {
    const result = pending.then(async () => {
      const key = "character-deletion:" + id;
      const proof = await store.get(key);
      const locked = Boolean(proof);
      if (action === "status") return { locked, ok: true };
      if (!id || !password.trim() || password.length > 128 || locked === (action === "lock"))
        return { locked, ok: false };
      if (proof) {
        const check = await derive(password, proof.salt);
        if (proof.digest.length !== check.length || check.reduce((diff, v, i) => diff | (v ^ proof.digest[i]), 0) !== 0)
          return { locked: true, ok: false };
        await store.set(key, null);
      } else {
        const salt = Array.from(crypto.getRandomValues(new Uint8Array(16)));
        await store.set(key, { salt, digest: await derive(password, salt) });
      }
      return { locked: !locked, ok: true };
    });
    pending = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
}
