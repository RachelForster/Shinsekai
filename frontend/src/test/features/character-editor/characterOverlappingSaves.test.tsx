import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Character } from "../../../entities/config/types";
import { sampleConfig } from "../../../shared/platform/sampleData";
import { renderCharacterPage, waitForAutosave, type RenderedCharacterPage } from "./characterPageHarness";
import { characterRow, createCharacterServer, pendingReply, type CharacterServer } from "./characterPageServer";

const repository = vi.hoisted(() => ({
  deleteCharacter: vi.fn(),
  listCharacters: vi.fn(),
  resetSelfPersona: vi.fn(),
  saveCharacter: vi.fn(),
  uploadCharacterSprites: vi.fn(),
}));

vi.mock("../../../entities/character/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/character/repository")>()),
  ...repository,
}));

vi.mock("../../../entities/config/repository", () => ({
  configQueryKey: ["config"],
  getAppConfig: async () => structuredClone(sampleConfig),
}));

let server: CharacterServer;

/** A character whose text does not contain its name, so that a rename does not ask about the text. */
const row = (name: string, changes: Partial<Character> = {}) =>
  characterRow(name, { character_setting: "Old text.", ...changes });

/** Makes the next save slow: the server takes it, and answers, when the test says so. */
function slowSave() {
  const gate = pendingReply<void>();
  repository.saveCharacter.mockImplementationOnce(async (character: Character, originalName?: string) => {
    await gate.promise;
    return server.save(character, originalName);
  });
  return { finish: () => act(async () => gate.resolve()) };
}

/** The name and the text of every save that was sent, in order. */
function sent(): string[] {
  return repository.saveCharacter.mock.calls.map(([saved]) => `${saved.name}: ${saved.character_setting}`);
}

/** Lets whatever is due go out, without the pause after which typed text is saved. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));

function rename(page: RenderedCharacterPage, name: string) {
  act(() => page.ctx.updateField("name", name));
  act(() => page.ctx.confirmIdentityField("name"));
}

/** Types a text and waits until its save is on the way, which stays there until `finish`. */
async function startSlowSave(page: RenderedCharacterPage, text: string) {
  const save = slowSave();
  page.type(text);
  await waitForAutosave();
  return save;
}

beforeEach(() => {
  localStorage.removeItem("shinsekai.character-editor.last");
  vi.resetAllMocks();
  server = createCharacterServer(row("Mika"), row("Rin"));
  repository.deleteCharacter.mockImplementation(async (name: string, id?: string) => server.remove(name, id));
  repository.listCharacters.mockImplementation(async () => server.list());
  repository.saveCharacter.mockImplementation(async (character: Character, originalName?: string) =>
    server.save(character, originalName),
  );
});

afterEach(cleanup);

describe("text that was put back in a character that is closed while a second save of it waits", () => {
  it("is saved when a rename still holds the mistake", async () => {
    const page = await renderCharacterPage();
    const save = slowSave();
    act(() => page.ctx.updateField("color", "#112233"));
    await waitForAutosave();
    page.type("A mistake.");
    rename(page, "Sora");
    page.type("Old text.");
    await page.open("Rin");
    await save.finish();
    await waitForAutosave();

    expect(sent()).toEqual(["Mika: Old text.", "Sora: A mistake.", "Sora: Old text."]);
    expect(server.row("Sora")).toMatchObject({ character_setting: "Old text.", color: "#112233" });
    await page.open("Sora");
    expect(page.ctx.draft.character_setting).toBe("Old text.");
  });

  it("is saved when a save from before the page was left still holds the mistake", async () => {
    const former = await renderCharacterPage();
    const save = slowSave();
    act(() => former.ctx.updateField("color", "#112233"));
    await waitForAutosave();
    former.type("A mistake.");
    const page = await former.openAgain();
    expect(page.ctx.draft.character_setting).toBe("A mistake.");
    page.type("Old text.");
    await page.open("Rin");
    await save.finish();
    await waitForAutosave();

    expect(sent()).toEqual(["Mika: Old text.", "Mika: A mistake.", "Mika: Old text."]);
    expect(server.row("Mika").character_setting).toBe("Old text.");
    await page.open("Mika");
    expect(page.ctx.draft.character_setting).toBe("Old text.");
  });
});

describe("text that was put back while a rename waits for a batch delete", () => {
  it("is saved after the rename when the character is closed", async () => {
    server = createCharacterServer(row("Mika"), row("Rin"), row("Yuki"));
    const page = await renderCharacterPage();
    const deleting = pendingReply<void>();
    repository.deleteCharacter.mockImplementationOnce(async (name: string, id?: string) => {
      await deleting.promise;
      server.remove(name, id);
    });
    act(() => void page.batchDelete([page.ctx.data[2]]));
    page.type("A mistake.");
    rename(page, "Sora");
    page.type("Old text.");
    await page.open("Rin");
    expect(sent()).toEqual([]);
    await act(async () => deleting.resolve());
    await waitForAutosave();
    expect(sent()).toEqual(["Sora: A mistake.", "Sora: Old text."]);
    expect(server.list().map((item) => item.name)).toEqual(["Sora", "Rin"]);
  });
});

describe("a rename around a page that was left and opened again", () => {
  it("waits for every save from before that, also for one that had not begun yet", async () => {
    const former = await renderCharacterPage();
    const save = await startSlowSave(former, "Typed first.");
    former.type("Typed second.");
    const page = await former.openAgain();
    rename(page, "Sora");
    await settle();
    expect(sent()).toEqual(["Mika: Typed first."]);
    const second = slowSave();
    await save.finish();
    await settle();
    expect(sent()).toEqual(["Mika: Typed first.", "Mika: Typed second."]);

    await second.finish();
    await waitFor(() => expect(sent()).toHaveLength(3));
    await waitForAutosave();
    expect(server.row("Sora").character_setting).toBe("Typed second.");
    expect(server.list()).toHaveLength(2);
  });

  it("ends when an earlier rename still waits as well, and lets later text be saved", async () => {
    const former = await renderCharacterPage();
    const save = await startSlowSave(former, "Typed first.");
    rename(former, "Sora");
    const page = await former.openAgain();
    rename(page, "Sora");
    await save.finish();

    await waitFor(() => expect(sent()).toHaveLength(3));
    await waitFor(() => expect(page.ctx.identityPending).toBe(false));
    expect(page.ctx.currentCharacterName).toBe("Sora");
    page.type("Typed after both.");
    await waitForAutosave();
    expect(server.row("Sora").character_setting).toBe("Typed after both.");
    expect(server.list()).toHaveLength(2);
  });

  it.each([
    ["name", "Sora", "Sora"],
    ["sprite_prefix", "sora", "Mika"],
  ] as const)("shows the new %s in the open character, and goes on saving it", async (field, value, name) => {
    const former = await renderCharacterPage();
    const save = slowSave();
    act(() => former.ctx.updateField(field, value));
    act(() => former.ctx.confirmIdentityField(field));
    await settle();
    const page = await former.openAgain();
    page.type("Typed during the rename.");
    await save.finish();

    await waitFor(() => expect(page.ctx.selected?.[field]).toBe(value));
    expect(page.ctx.currentCharacterName).toBe(name);
    expect(page.ctx.draft).toMatchObject({ character_setting: "Typed during the rename.", [field]: value });
    await waitForAutosave();
    page.type("Typed after the rename.");
    await waitForAutosave();
    expect(server.row(name)).toMatchObject({ character_setting: "Typed after the rename.", [field]: value });
    expect(page.ctx.autoSavePhase).toBe("saved");
  });

  it("leaves another name that is typed meanwhile", async () => {
    const former = await renderCharacterPage();
    const save = slowSave();
    rename(former, "Sora");
    await settle();
    const page = await former.openAgain();
    act(() => page.ctx.updateField("name", "Yuki"));
    await save.finish();
    await waitFor(() => expect(page.ctx.currentCharacterName).toBe("Sora"));
    expect(page.ctx.draft.name).toBe("Yuki");
    expect(page.ctx.nameDirty).toBe(true);
  });
});

describe("what is confirmed while a rename from before the page was left still runs", () => {
  async function reopenDuringRename() {
    const former = await renderCharacterPage();
    const renaming = slowSave();
    rename(former, "Sora");
    await settle();
    expect(sent()).toEqual(["Sora: Old text."]);
    return { page: await former.openAgain(), renaming };
  }

  it("deletes the character only after the rename", async () => {
    const { page, renaming } = await reopenDuringRename();
    act(() => page.ctx.requestCharacterDelete());
    act(() => page.ctx.confirmDeleteCharacter());
    await settle();
    expect(repository.deleteCharacter).not.toHaveBeenCalled();

    await renaming.finish();
    await waitFor(() => expect(page.ctx.data.map((item) => item.name)).toEqual(["Rin"]));
    await waitForAutosave();
    expect(repository.deleteCharacter.mock.calls).toEqual([["Sora", "id-mika"]]);
    expect(server.list().map((item) => item.name)).toEqual(["Rin"]);
    expect(page.ctx.currentCharacterName).toBe("Rin");
  });

  it("deletes the character in a batch only after the rename", async () => {
    const { page, renaming } = await reopenDuringRename();
    let removed: readonly string[] | void;
    act(() => void page.batchDelete([page.ctx.data[0]]).then((ids) => (removed = ids)));
    await settle();
    expect(repository.deleteCharacter).not.toHaveBeenCalled();

    await renaming.finish();
    await waitFor(() => expect(removed).toEqual(["id-mika"]));
    await waitForAutosave();
    expect(repository.deleteCharacter.mock.calls).toEqual([["Sora", "id-mika"]]);
    expect(server.list().map((item) => item.name)).toEqual(["Rin"]);
    expect(page.ctx.data.map((item) => item.name)).toEqual(["Rin"]);
  });

  it("puts the persona back to its preset only after the rename", async () => {
    server = createCharacterServer(row("Mika", { id: "__self__", is_builtin: true }), row("Rin"));
    repository.resetSelfPersona.mockImplementation(async () => {
      server.save(row("Mika", { character_setting: "Preset.", id: "__self__", is_builtin: true }));
      return { character: server.row("Mika"), filesRemain: false };
    });
    const { page, renaming } = await reopenDuringRename();
    act(() => page.ctx.selfPersonaReset.request());
    act(() => page.ctx.selfPersonaReset.confirm());
    await settle();
    expect(repository.resetSelfPersona).not.toHaveBeenCalled();

    await renaming.finish();
    await waitFor(() => expect(page.ctx.draft.character_setting).toBe("Preset."));
    await waitForAutosave();
    expect(server.list().map((item) => `${item.name}: ${item.character_setting}`)).toEqual([
      "Mika: Preset.",
      "Rin: Old text.",
    ]);
  });
});

describe("a delete that fails", () => {
  it("reloads the list, for what it had not taken in during the delete", async () => {
    const page = await renderCharacterPage();
    const renaming = slowSave();
    rename(page, "Sora");
    await settle();
    repository.deleteCharacter.mockRejectedValueOnce(new Error("The character is locked."));
    act(() => page.ctx.requestCharacterDelete());
    act(() => page.ctx.confirmDeleteCharacter());
    await renaming.finish();

    await waitFor(() => expect(repository.deleteCharacter).toHaveBeenCalledOnce());
    await waitFor(() => expect(page.ctx.data.map((item) => item.name)).toEqual(["Sora", "Rin"]));
  });
});

describe("a character that is deleted in a batch", () => {
  it("does not come back with text that was kept for it while the rest of the batch still runs", async () => {
    server = createCharacterServer(row("Mika"), row("Rin"), row("Yuki"));
    const page = await renderCharacterPage();
    const save = await startSlowSave(page, "Typed first.");
    page.type("Typed second.");
    repository.uploadCharacterSprites.mockImplementation(async () => server.change("Mika", {}));
    act(() => page.sprites.uploadSprites(["D:/new/3.png"]));
    await page.open("Rin");
    const [mika, , yuki] = page.ctx.data;
    const lastDelete = pendingReply<void>();
    repository.deleteCharacter
      .mockImplementationOnce(async (name: string, id?: string) => server.remove(name, id))
      .mockImplementationOnce(async (name: string, id?: string) => {
        await lastDelete.promise;
        server.remove(name, id);
      });
    let removed: readonly string[] | void;
    act(() => void page.batchDelete([mika, yuki]).then((ids) => (removed = ids)));
    await save.finish();
    await waitFor(() => expect(repository.deleteCharacter).toHaveBeenCalledTimes(2));
    await waitForAutosave();
    await act(async () => lastDelete.resolve());

    await waitFor(() => expect(removed).toEqual(["id-mika", "id-yuki"]));
    await waitForAutosave();
    expect(sent()).toEqual(["Mika: Typed first."]);
    expect(server.list().map((item) => item.name)).toEqual(["Rin"]);
    expect(page.ctx.data.map((item) => item.name)).toEqual(["Rin"]);
  });

  it("takes text along whose save had failed", async () => {
    const page = await renderCharacterPage();
    repository.saveCharacter.mockRejectedValueOnce(new Error("offline"));
    page.type("Never saved.");
    await waitForAutosave();
    await page.open("Rin");
    const mika = page.ctx.data[0];
    await act(async () => void (await page.batchDelete([mika])));
    expect(server.list().map((item) => item.name)).toEqual(["Rin"]);

    server.save(row("Mika"));
    act(() => page.ctx.invalidateCharacters());
    await waitFor(() => expect(page.listed("Mika")).toBeDefined());
    await page.open("Mika");
    expect(page.ctx.draft.character_setting).toBe("Old text.");
  });
});
