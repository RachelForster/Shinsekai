import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { CharacterBasicSection } from "../../../features/character-editor/CharacterBasicSection";
import { CharacterDeletionActions } from "../../../features/character-editor/CharacterDeletionActions";
import { createCharacter } from "../../../features/character-editor/characterEditorUtils";
import { notifyCharacterLockChanged } from "../../../features/character-editor/characterLockSync";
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

it("places the built-in persona badge in the same heading row as Basic info", async () => {
  const persona = {
    ...createCharacter(),
    id: "__self__",
    is_builtin: true,
    name: "自设",
    sprite_prefix: "__self__",
  };
  const { container } = render(
    <I18nProvider language="en">
      <CharacterBasicSection
        colorPickerValue="#ffffff"
        draft={persona}
        nameError=""
        onChange={vi.fn()}
        onColorInputRef={vi.fn()}
        onDelete={vi.fn()}
        onPickColor={vi.fn()}
        onPronunciationTextChange={vi.fn()}
        onResetPersona={vi.fn()}
        pronunciationText=""
        savedId="__self__"
      />
    </I18nProvider>,
  );

  await screen.findByRole("button", { name: LOCK });
  const heading = container.querySelector(".character-basic-section__heading");
  const actions = container.querySelector(".character-persona-actions");
  expect(heading).not.toBeNull();
  expect(heading?.querySelector(".section__title")?.textContent).toBe("Basic info");
  expect(heading?.querySelector(".character-builtin-badge")?.textContent).toBe("Built-in Persona");
  expect(actions?.querySelector(".character-builtin-badge")).toBeNull();
});

it("updates its lock state when changed from another view such as batch manage", async () => {
  const { del, reset } = show();
  await screen.findByRole("button", { name: LOCK });
  expect(del).toBeEnabled();
  expect(reset).toBeEnabled();

  act(() => {
    notifyCharacterLockChanged("__self__", true);
  });

  expect(screen.getByRole("button", { name: UNLOCK })).toHaveAttribute("aria-pressed", "true");
  expect(del).toBeDisabled();
  expect(reset).toBeDisabled();

  act(() => {
    notifyCharacterLockChanged("__self__", false);
  });

  expect(screen.getByRole("button", { name: LOCK })).toHaveAttribute("aria-pressed", "false");
  expect(del).toBeEnabled();
  expect(reset).toBeEnabled();
});
