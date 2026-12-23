import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { CharacterDeletionActions } from "../../../features/character-editor/CharacterDeletionActions";
import { I18nProvider } from "../../../shared/i18n";

const mocks = vi.hoisted(() => ({ guard: vi.fn() }));
vi.mock("../../../entities/character/repository", () => ({ characterDeletionGuard: mocks.guard }));

const LOCK = "Lock against deletion";
const UNLOCK = "Locked. Click to unlock";
const FAILED = "Could not update the lock. Retry";

function show(onDelete = vi.fn()) {
  render(
    <I18nProvider language="en">
      <CharacterDeletionActions characterId="__self__" persona busy={false} onDelete={onDelete} onReset={vi.fn()} />
    </I18nProvider>,
  );
  return {
    onDelete,
    del: screen.getByRole("button", { name: "Delete" }),
    reset: screen.getByRole("button", { name: "Restore defaults" }),
  };
}

beforeEach(() => {
  let locked = false;
  mocks.guard.mockReset();
  mocks.guard.mockImplementation(async (_id: string, action: string) => {
    if (action !== "status") locked = action === "lock";
    return { ok: true, locked };
  });
});

it("locks with one click, blocks reset and deletion, and unlocks without deleting", async () => {
  const { del, reset, onDelete } = show();
  expect(del).toBeDisabled();
  const lock = await screen.findByRole("button", { name: LOCK });
  expect(lock).toHaveAttribute("aria-pressed", "false");
  expect(del).toBeEnabled();
  expect(reset).toBeEnabled();

  fireEvent.click(lock);
  const unlock = await screen.findByRole("button", { name: UNLOCK });
  expect(unlock).toHaveAttribute("aria-pressed", "true");
  expect(del).toBeDisabled();
  expect(reset).toBeDisabled();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(mocks.guard).toHaveBeenLastCalledWith("__self__", "lock");

  fireEvent.click(unlock);
  await screen.findByRole("button", { name: LOCK });
  expect(mocks.guard).toHaveBeenLastCalledWith("__self__", "unlock");
  expect(del).toBeEnabled();
  expect(reset).toBeEnabled();
  expect(onDelete).not.toHaveBeenCalled();
});

it("says when a change did not go through and tries again on the next click", async () => {
  const { del } = show();
  const lock = await screen.findByRole("button", { name: LOCK });
  mocks.guard.mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(lock);
  const failed = await screen.findByRole("button", { name: FAILED });
  expect(failed).toHaveAttribute("aria-pressed", "false");
  expect(del).toBeEnabled();

  fireEvent.click(failed);
  await screen.findByRole("button", { name: UNLOCK });
  expect(del).toBeDisabled();
});

it("keeps deletion off while the lock cannot be read, and reads it again on a click", async () => {
  mocks.guard.mockRejectedValueOnce(new Error("offline"));
  const { del, reset } = show();
  const failed = await screen.findByRole("button", { name: FAILED });
  expect(del).toBeDisabled();
  expect(reset).toBeDisabled();

  fireEvent.click(failed);
  await screen.findByRole("button", { name: LOCK });
  expect(mocks.guard).toHaveBeenLastCalledWith("__self__", "status");
  expect(del).toBeEnabled();
});

it("shows no lock for a character that is not saved yet", () => {
  render(
    <I18nProvider language="en">
      <CharacterDeletionActions
        characterId={undefined}
        persona={false}
        busy={false}
        onDelete={vi.fn()}
        onReset={vi.fn()}
      />
    </I18nProvider>,
  );
  expect(screen.queryByRole("button", { name: LOCK })).toBeNull();
  expect(mocks.guard).not.toHaveBeenCalled();
});
