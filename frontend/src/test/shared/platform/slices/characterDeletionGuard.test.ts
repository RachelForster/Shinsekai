import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  createDeletionGuard,
  sameDeletionProof,
  type DeletionProof,
} from "../../../../shared/platform/slices/characterDeletionGuard";
import { createStandalonePlatform } from "../../../../shared/platform/standalone";
import {
  clearAllStandaloneStorage,
  getKvConfig,
  replaceKvConfig,
} from "../../../../shared/platform/standalone/storage/indexedDbStore";

/** One storage shared by every tab; each tab may be told to wait before it writes. */
function sharedStorage() {
  const kept = new Map<string, DeletionProof | null>();
  return (beforeWrite: Promise<void> = Promise.resolve()) =>
    createDeletionGuard({
      get: async (key) => kept.get(key),
      replace: async (key, seen, next) => {
        await beforeWrite;
        if (!sameDeletionProof(kept.get(key), seen)) return false;
        kept.set(key, next);
        return true;
      },
    });
}

describe("the deletion lock with more than one tab open", () => {
  beforeEach(async () => {
    await clearAllStandaloneStorage();
  });

  afterEach(async () => {
    await clearAllStandaloneStorage();
  });

  it("keeps one password when two tabs lock the same character at once", async () => {
    const tabs = [createStandalonePlatform({ target: "toy" }), createStandalonePlatform({ target: "toy" })];
    const passwords = ["made-up-one", "made-up-two"];

    const results = await Promise.all(
      tabs.map((tab, index) => tab.characters.deletionGuard("mika", "lock", passwords[index])),
    );

    expect(results.map((result) => result.locked)).toEqual([true, true]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    const winner = results.findIndex((result) => result.ok);
    const [reader] = tabs;
    // The tab that was told it failed cannot open the lock, and the one that was told it worked can.
    expect(await reader.characters.deletionGuard("mika", "unlock", passwords[1 - winner])).toEqual({
      ok: false,
      locked: true,
    });
    expect(await reader.characters.deletionGuard("mika", "unlock", passwords[winner])).toEqual({
      ok: true,
      locked: false,
    });
  });

  it("does not undo a lock another tab set while this one was still unlocking", async () => {
    const tab = sharedStorage();
    let release = () => {};
    const slow = tab(new Promise<void>((resolve) => (release = resolve)));
    const quick = tab();
    expect(await quick("mika", "lock", "made-up-one")).toEqual({ ok: true, locked: true });

    const late = slow("mika", "unlock", "made-up-one");
    expect(await quick("mika", "unlock", "made-up-one")).toEqual({ ok: true, locked: false });
    expect(await quick("mika", "lock", "made-up-two")).toEqual({ ok: true, locked: true });
    release();

    expect(await late).toEqual({ ok: false, locked: true });
    expect(await quick("mika", "status")).toEqual({ ok: true, locked: true });
    expect(await quick("mika", "unlock", "made-up-one")).toEqual({ ok: false, locked: true });
    expect(await quick("mika", "unlock", "made-up-two")).toEqual({ ok: true, locked: false });
  });

  it("reports a lock that was opened meanwhile instead of locking over it", async () => {
    const tab = sharedStorage();
    let release = () => {};
    const slow = tab(new Promise<void>((resolve) => (release = resolve)));
    const quick = tab();

    const late = slow("mika", "lock", "made-up-one");
    expect(await quick("mika", "lock", "made-up-two")).toEqual({ ok: true, locked: true });
    expect(await quick("mika", "unlock", "made-up-two")).toEqual({ ok: true, locked: false });
    release();

    // Nothing was kept when this tab looked, and nothing is kept now: its own write goes through.
    expect(await late).toEqual({ ok: true, locked: true });
    expect(await quick("mika", "unlock", "made-up-one")).toEqual({ ok: true, locked: false });
  });

  it("writes a stored value only while it is still the one that was read", async () => {
    const key = "character-deletion:test";
    const first: DeletionProof = { salt: [1], digest: [2] };
    const second: DeletionProof = { salt: [3], digest: [4] };
    const nothingKept = (current: DeletionProof | null | undefined) => sameDeletionProof(current, null);

    expect(await replaceKvConfig<DeletionProof | null>(key, nothingKept, first)).toBe(true);
    expect(await replaceKvConfig<DeletionProof | null>(key, nothingKept, second)).toBe(false);
    expect(await getKvConfig<DeletionProof>(key)).toEqual(first);
    expect(await replaceKvConfig<DeletionProof | null>(key, (now) => sameDeletionProof(now, first), null)).toBe(true);
    expect(await getKvConfig<DeletionProof | null>(key)).toBeNull();
    expect(await replaceKvConfig<DeletionProof | null>(key, nothingKept, second)).toBe(true);

    expect(sameDeletionProof(first, { salt: [1], digest: [2] })).toBe(true);
    expect(sameDeletionProof(first, second)).toBe(false);
    expect(sameDeletionProof(first, null)).toBe(false);
    expect(sameDeletionProof(undefined, null)).toBe(true);
  });
});
