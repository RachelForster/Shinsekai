import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createDeletionGuard } from "../../../../shared/platform/slices/characterDeletionGuard";
import { createStandalonePlatform } from "../../../../shared/platform/standalone";
import { clearAllStandaloneStorage, setKvConfig } from "../../../../shared/platform/standalone/storage/indexedDbStore";

describe("the deletion lock", () => {
  beforeEach(async () => {
    await clearAllStandaloneStorage();
  });

  afterEach(async () => {
    await clearAllStandaloneStorage();
  });

  it("locks and unlocks with no password, and doing either twice changes nothing", async () => {
    const guard = createDeletionGuard();

    expect(await guard("mika", "status")).toEqual({ ok: true, locked: false });
    expect(await guard("mika", "lock")).toEqual({ ok: true, locked: true });
    expect(await guard("mika", "lock")).toEqual({ ok: true, locked: true });
    expect(await guard("alice", "status")).toEqual({ ok: true, locked: false });
    expect(await guard("mika", "unlock")).toEqual({ ok: true, locked: false });
    expect(await guard("mika", "unlock")).toEqual({ ok: true, locked: false });
    expect(await guard("mika", "status")).toEqual({ ok: true, locked: false });
    expect(await guard("", "lock")).toEqual({ ok: false, locked: false });
  });

  it("is seen by another tab of the standalone app", async () => {
    const first = createStandalonePlatform({ target: "toy" });
    const second = createStandalonePlatform({ target: "toy" });

    expect(await first.characters.deletionGuard("mika", "lock")).toEqual({ ok: true, locked: true });
    expect(await second.characters.deletionGuard("mika", "status")).toEqual({ ok: true, locked: true });
    expect(await second.characters.deletionGuard("mika", "unlock")).toEqual({ ok: true, locked: false });
    expect(await first.characters.deletionGuard("mika", "status")).toEqual({ ok: true, locked: false });
  });

  it("reads whatever an earlier build kept under the key as a plain lock", async () => {
    await setKvConfig("character-deletion:mika", { salt: [1], digest: [2] });
    const tab = createStandalonePlatform({ target: "toy" });

    expect(await tab.characters.deletionGuard("mika", "status")).toEqual({ ok: true, locked: true });
    expect(await tab.characters.deletionGuard("mika", "unlock")).toEqual({ ok: true, locked: false });
    expect(await tab.characters.deletionGuard("mika", "status")).toEqual({ ok: true, locked: false });
  });
});
