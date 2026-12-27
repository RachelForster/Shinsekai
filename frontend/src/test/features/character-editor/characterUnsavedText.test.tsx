import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Character } from "../../../entities/config/types";
import { sampleConfig } from "../../../shared/platform/sampleData";
import { CROP, renderCharacterPage, waitForAutosave, type RenderedCharacterPage } from "./characterPageHarness";
import { characterRow, createCharacterServer, pendingReply, type CharacterServer } from "./characterPageServer";

const repository = vi.hoisted(() => ({
  deleteCharacter: vi.fn(),
  listCharacters: vi.fn(),
  saveCharacter: vi.fn(),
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

/** Makes the next save slow: the server takes it, and answers, when the test says so. */
function slowSave() {
  const gate = pendingReply<void>();
  repository.saveCharacter.mockImplementationOnce(async (character: Character, originalName?: string) => {
    await gate.promise;
    return server.save(character, originalName);
  });
  return {
    fail: () => act(async () => gate.reject(new Error("offline"))),
    finish: () => act(async () => gate.resolve()),
  };
}

function sentSettings(): string[] {
  return repository.saveCharacter.mock.calls.map(([character]) => (character as Character).character_setting);
}

beforeEach(() => {
  localStorage.removeItem("shinsekai.character-editor.last");
  vi.resetAllMocks();
  server = createCharacterServer(characterRow("Mika"), characterRow("Rin"));
  repository.listCharacters.mockImplementation(async () => server.list());
  repository.saveCharacter.mockImplementation(async (character: Character, originalName?: string) =>
    server.save(character, originalName),
  );
});

afterEach(cleanup);

describe("a portrait crop saved while typed text is on its way", () => {
  async function startSlowSave() {
    const page = await renderCharacterPage();
    const save = slowSave();
    page.type("Typed first.");
    await waitForAutosave();
    expect(sentSettings()).toEqual(["Typed first."]);
    act(() => page.sprites.handleOpenPortraitCrop());
    return { page, save };
  }

  async function expectKept(page: RenderedCharacterPage, setting: string) {
    await waitFor(() => expect(page.listed("Mika")?.sprites[0].portrait_crop).toEqual(CROP));
    await waitForAutosave();
    expect(page.ctx.draft.character_setting).toBe(setting);
    expect(page.ctx.draft.sprites[0].portrait_crop).toEqual(CROP);
    expect(page.listed("Mika")?.character_setting).toBe(setting);
    expect(server.row("Mika").character_setting).toBe(setting);
    expect(server.row("Mika").sprites[0].portrait_crop).toEqual(CROP);
  }

  it("keeps the text when its save is answered before the crop is saved", async () => {
    const { page, save } = await startSlowSave();
    await save.finish();
    expect(page.listed("Mika")?.character_setting).toBe("Typed first.");
    page.saveCrop();
    await expectKept(page, "Typed first.");
    expect(sentSettings()).toEqual(["Typed first.", "Typed first."]);
  });

  it("keeps the text when its save is answered after the crop was confirmed", async () => {
    const { page, save } = await startSlowSave();
    page.saveCrop();
    await save.finish();
    await expectKept(page, "Typed first.");
    expect(sentSettings()).toEqual(["Typed first.", "Typed first."]);
  });

  it("keeps what was typed after that save began", async () => {
    const page = await renderCharacterPage();
    const save = slowSave();
    page.type("Typed first.");
    await waitForAutosave();
    page.type("Typed second.");
    act(() => page.sprites.handleOpenPortraitCrop());
    page.saveCrop();
    await save.finish();
    await expectKept(page, "Typed second.");
  });

  it("keeps the text when its save fails", async () => {
    const { page, save } = await startSlowSave();
    page.saveCrop();
    await save.fail();
    await expectKept(page, "Typed first.");
  });

  it.each([
    ["name", "Mikasa"],
    ["sprite_prefix", "mikasa"],
  ] as const)("waits for a new %s that is still being saved", async (field, value) => {
    const page = await renderCharacterPage();
    page.type("Typed first.");
    act(() => page.ctx.updateField(field, value));
    const save = slowSave();
    act(() => page.ctx.confirmIdentityField(field));
    await waitFor(() => expect(sentSettings()).toEqual(["Typed first."]));
    act(() => page.sprites.handleOpenPortraitCrop());
    page.saveCrop();
    await save.finish();
    await waitFor(() => expect(server.list()[0].sprites[0].portrait_crop).toEqual(CROP));
    await waitForAutosave();
    expect(server.list()[0]).toMatchObject({ character_setting: "Typed first.", [field]: value });
    expect(page.ctx.draft).toMatchObject({ character_setting: "Typed first.", [field]: value });
  });

  it("does not take back what another request has changed in the meantime", async () => {
    const page = await renderCharacterPage();
    const save = slowSave();
    page.type("Typed first.");
    await waitForAutosave();
    let release = () => {};
    act(() => {
      release = page.ctx.beginSectionBusy("character-model-state").release;
    });
    const avatars = { live2d: { emotion_tags: "", model_path: "data/live2d/mika.model3.json", sprites: [] } };
    act(() => page.ctx.syncModelStateCharacter({ ...server.row("Mika"), avatar_type: "live2d", avatars }));
    act(() => release());

    await save.finish();

    expect(page.listed("Mika")).toMatchObject({ avatar_type: "live2d", avatars, character_setting: "Typed first." });
    expect(page.ctx.draft).toMatchObject({ avatar_type: "live2d", avatars, character_setting: "Typed first." });
  });

  it("is not replaced by the text from before it in a later reply about the character's model", async () => {
    const page = await renderCharacterPage();
    const before = server.row("Mika");
    page.type("Typed first.");
    await waitForAutosave();
    expect(server.row("Mika").character_setting).toBe("Typed first.");
    const avatars = { live2d: { emotion_tags: "", model_path: "data/live2d/mika.model3.json", sprites: [] } };
    act(() => page.ctx.syncModelStateCharacter({ ...before, avatar_type: "live2d", avatars }));

    expect(page.listed("Mika")).toMatchObject({ avatar_type: "live2d", avatars, character_setting: "Typed first." });
    expect(page.ctx.draft).toMatchObject({ avatar_type: "live2d", avatars, character_setting: "Typed first." });
  });
});

describe("a character that is left and opened again during a slow save", () => {
  it("shows and saves the text that was typed after the save began", async () => {
    const page = await renderCharacterPage();
    const save = slowSave();
    page.type("First.");
    await waitForAutosave();
    page.type("Second.");
    await page.open("Rin");
    await page.open("Mika");
    expect(page.ctx.draft.character_setting).toBe("Second.");

    await save.finish();
    await waitForAutosave();

    expect(page.ctx.draft.character_setting).toBe("Second.");
    expect(server.row("Mika").character_setting).toBe("Second.");
    expect(sentSettings()).toEqual(["First.", "Second."]);
    expect(server.row("Rin")).toEqual(characterRow("Rin"));
  });

  it("goes on from there", async () => {
    const page = await renderCharacterPage();
    const save = slowSave();
    page.type("First.");
    await waitForAutosave();
    act(() => page.ctx.setPronunciationText("Mika=mee-ka"));
    page.type("Second.");
    await page.open("Rin");
    await page.open("Mika");
    expect(page.ctx.pronunciationText).toBe("Mika=mee-ka");
    page.type("Second. Third.");
    await waitForAutosave();
    await save.finish();
    await waitForAutosave();

    expect(page.ctx.draft.character_setting).toBe("Second. Third.");
    expect(server.row("Mika")).toMatchObject({
      character_setting: "Second. Third.",
      pronunciation_map: { Mika: "mee-ka" },
    });
  });

  it("shows the text that is being saved", async () => {
    const page = await renderCharacterPage();
    const save = slowSave();
    page.type("First.");
    await waitForAutosave();
    await page.open("Rin");
    await page.open("Mika");
    expect(page.ctx.draft.character_setting).toBe("First.");

    await save.finish();
    await waitForAutosave();
    expect(page.ctx.draft).toEqual(server.row("Mika"));
    expect(sentSettings()).toEqual(["First."]);
  });

  it.each([
    ["it stays closed", false],
    ["it is opened again", true],
  ])("takes back a text that was put back before leaving, when %s", async (_case, reopen) => {
    const page = await renderCharacterPage();
    const save = slowSave();
    page.type("A mistake.");
    await waitForAutosave();
    page.type("About Mika.");
    await page.open("Rin");
    if (reopen) {
      await page.open("Mika");
    }
    await save.finish();
    await waitForAutosave();

    expect(server.row("Mika").character_setting).toBe("About Mika.");
    if (reopen) {
      expect(page.ctx.draft.character_setting).toBe("About Mika.");
    }
  });

  it("saves text that was put back, also when a dialog was opened before that save ended", async () => {
    const page = await renderCharacterPage();
    const save = slowSave();
    page.type("A mistake.");
    await waitForAutosave();
    page.type("About Mika.");
    await page.open("Rin");
    await page.open("Mika");
    act(() => page.sprites.handleOpenPortraitCrop());
    await save.finish();
    act(() => page.sprites.closePortraitCrop());
    await waitForAutosave();
    expect(page.ctx.draft.character_setting).toBe("About Mika.");
    expect(server.row("Mika").character_setting).toBe("About Mika.");
  });

  it("still has the text when the save has failed", async () => {
    const page = await renderCharacterPage();
    const save = slowSave();
    page.type("First.");
    await waitForAutosave();
    await page.open("Rin");
    await save.fail();
    expect(server.row("Mika").character_setting).toBe("About Mika.");

    await page.open("Mika");
    expect(page.ctx.draft.character_setting).toBe("First.");
    await waitForAutosave();
    expect(server.row("Mika").character_setting).toBe("First.");
  });

  it("follows the list again once everything is saved", async () => {
    const page = await renderCharacterPage();
    const save = slowSave();
    page.type("First.");
    await waitForAutosave();
    page.type("Second.");
    await page.open("Rin");
    await save.finish();
    await waitForAutosave();
    expect(server.row("Mika").character_setting).toBe("Second.");
    server.change("Mika", { character_setting: "Rewritten on the computer." });
    act(() => page.ctx.invalidateCharacters());
    await waitFor(() => expect(page.listed("Mika")?.character_setting).toBe("Rewritten on the computer."));

    await page.open("Mika");
    expect(page.ctx.draft).toEqual(server.row("Mika"));
  });
});

describe("a rename that was confirmed during a batch delete", () => {
  it("waits for the batch, and does not bring the character back", async () => {
    const page = await renderCharacterPage();
    const firstDelete = pendingReply<void>();
    repository.deleteCharacter.mockImplementationOnce(() => firstDelete.promise).mockResolvedValue(undefined);
    const [mika, rin] = page.ctx.data;
    let removed: readonly string[] | void;
    act(() => {
      void page.batchDelete([rin, mika]).then((ids) => {
        removed = ids;
      });
    });
    await waitFor(() => expect(repository.deleteCharacter).toHaveBeenCalledOnce());
    act(() => page.ctx.updateField("name", "Mikasa"));
    act(() => page.ctx.confirmIdentityField("name"));
    act(() => page.ctx.confirmRenameKeepText());
    await waitFor(() => expect(page.ctx.identityPending).toBe(true));
    server = createCharacterServer(characterRow("Sora"));
    await act(async () => firstDelete.resolve());

    await waitFor(() => expect(removed).toEqual(["id-rin", "id-mika"]));
    await waitFor(() => expect(page.ctx.data.map((item) => item.name)).toEqual(["Sora"]));
    expect(repository.saveCharacter).not.toHaveBeenCalled();
  });
});

describe("a character that could not be deleted", () => {
  async function failToDelete(page: RenderedCharacterPage) {
    repository.deleteCharacter.mockRejectedValueOnce(new Error("The character is locked."));
    act(() => page.ctx.requestCharacterDelete());
    act(() => page.ctx.confirmDeleteCharacter());
    await waitFor(() => expect(repository.deleteCharacter).toHaveBeenCalledWith("Mika", "id-mika"));
    act(() => page.ctx.cancelDeleteCharacter());
  }

  it("goes on saving what is typed in it", async () => {
    const page = await renderCharacterPage();
    page.type("Typed right before.");
    await failToDelete(page);
    await waitForAutosave();
    expect(server.row("Mika").character_setting).toBe("Typed right before.");

    page.type("Typed after it.");
    await waitForAutosave();
    expect(server.row("Mika").character_setting).toBe("Typed after it.");
    expect(page.listed("Mika")?.character_setting).toBe("Typed after it.");
    expect(page.ctx.autoSavePhase).toBe("saved");
  });

  it("holds the text of a save that was running when the delete began", async () => {
    const page = await renderCharacterPage();
    const save = slowSave();
    page.type("Typed right before.");
    await waitForAutosave();
    repository.deleteCharacter.mockRejectedValueOnce(new Error("The character is locked."));
    act(() => page.ctx.requestCharacterDelete());
    act(() => page.ctx.confirmDeleteCharacter());
    await save.finish();
    await waitFor(() => expect(repository.deleteCharacter).toHaveBeenCalledOnce());
    expect(page.listed("Mika")?.character_setting).toBe("Typed right before.");
  });
});
