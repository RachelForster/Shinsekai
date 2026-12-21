import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { CharacterDeletionActions } from "../../../features/character-editor/CharacterDeletionActions";
import { I18nProvider } from "../../../shared/i18n";

vi.mock("../../../entities/character/repository", () => ({
  characterDeletionGuard: async (_id: string, action: string, password?: string) => {
    const ok = action !== "unlock" || password === "local-password";
    return { ok, locked: action === "lock" || !ok };
  },
}));

it("checks the repeated password, blocks reset and deletion, and unlocks without auto-deleting", async () => {
  const onDelete = vi.fn();
  render(
    <I18nProvider language="en">
      <CharacterDeletionActions
        characterId="__self__"
        name="Player"
        persona
        busy={false}
        onDelete={onDelete}
        onReset={vi.fn()}
      />
    </I18nProvider>,
  );
  const del = screen.getByRole("button", { name: "Delete" });
  const reset = screen.getByRole("button", { name: "Restore defaults" });
  fireEvent.click(await screen.findByRole("button", { name: "Lock" }));
  const dialog = within(screen.getByRole("dialog"));
  const type = (node: HTMLElement, value: string) => fireEvent.change(node, { target: { value } });
  type(dialog.getByLabelText("Password"), "local-password");
  type(dialog.getByLabelText("Repeat password"), "typo");
  fireEvent.click(dialog.getByRole("button", { name: "Confirm" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent("Passwords do not match");
  type(dialog.getByLabelText("Repeat password"), "local-password");
  fireEvent.click(dialog.getByRole("button", { name: "Confirm" }));
  const unlock = await screen.findByRole("button", { name: "Unlock" });
  expect(del).toBeDisabled();
  expect(reset).toBeDisabled();
  fireEvent.click(unlock);
  const prompt = within(screen.getByRole("dialog"));
  type(prompt.getByLabelText("Password"), "wrong");
  fireEvent.click(prompt.getByRole("button", { name: "Confirm" }));
  expect(await prompt.findByRole("alert")).toHaveTextContent("Incorrect password");
  expect(del).toBeDisabled();
  type(prompt.getByLabelText("Password"), "local-password");
  fireEvent.click(prompt.getByRole("button", { name: "Confirm" }));
  await screen.findByRole("button", { name: "Lock" });
  expect(del).toBeEnabled();
  expect(reset).toBeEnabled();
  expect(onDelete).not.toHaveBeenCalled();
});
