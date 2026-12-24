import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { listCharacterDeletionLocks } from "../../../../entities/character/repository";
import { createCharactersHttpPlatform } from "../../../../shared/platform/slices/characterHttpPlatform";
import { createDeletionGuard } from "../../../../shared/platform/slices/characterDeletionGuard";
import { createStandalonePlatform } from "../../../../shared/platform/standalone";
import { clearAllStandaloneStorage, setKvConfig } from "../../../../shared/platform/standalone/storage/indexedDbStore";
import { resetPlatformForModeSwitch } from "../../../../shared/platform/platform";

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

  it("loads locks in one HTTP request when listDeletionLocks is available and falls back to per-id status otherwise", async () => {
    const requestJson = vi.fn().mockResolvedValue({ ids: ["mika"], ok: true });
    const httpCharacters = createCharactersHttpPlatform({
      encodePath: encodeURIComponent,
      exportPackage: vi.fn(),
      isFileList: () => false,
      requestJson,
      uploadFiles: vi.fn(),
      waitForTask: vi.fn(),
    } as never);

    expect(await httpCharacters.listDeletionLocks?.()).toEqual(["mika"]);
    expect(requestJson).toHaveBeenCalledWith("/api/characters/deletion-guard", {
      body: JSON.stringify({ action: "list" }),
      method: "POST",
    });

    const previousIpc = window.__SHINSEKAI_IPC__;
    try {
      window.__SHINSEKAI_IPC__ = {
        characters: {
          deletionGuard: vi.fn(),
          listDeletionLocks: vi.fn().mockResolvedValue(["mika"]),
        },
      } as never;
      resetPlatformForModeSwitch();
      expect(await listCharacterDeletionLocks(["mika", "alice", "mika", ""])).toEqual({
        alice: false,
        mika: true,
      });

      window.__SHINSEKAI_IPC__ = {
        characters: {
          deletionGuard: vi.fn(async (id: string) => ({ locked: id === "__self__", ok: true })),
        },
      } as never;
      resetPlatformForModeSwitch();
      expect(await listCharacterDeletionLocks(["__self__", "alice"])).toEqual({
        __self__: true,
        alice: false,
      });
    } finally {
      window.__SHINSEKAI_IPC__ = previousIpc;
      resetPlatformForModeSwitch();
    }
  });
});
