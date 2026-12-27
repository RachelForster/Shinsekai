import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Character, VoiceReference } from "../../../entities/config/types";
import { sampleConfig } from "../../../shared/platform/sampleData";
import type { SpriteVoiceType, VoiceReferenceUpdateItem } from "../../../shared/platform/types";
import { renderCharacterPage, waitForAutosave, type RenderedCharacterPage } from "./characterPageHarness";
import { characterRow, createCharacterServer, pendingReply, type CharacterServer } from "./characterPageServer";

const repository = vi.hoisted(() => ({
  deleteCharacter: vi.fn(),
  listCharacters: vi.fn(),
  saveCharacter: vi.fn(),
  saveSpriteVoiceText: vi.fn(),
  saveSpriteVoiceType: vi.fn(),
  updateCharacterVoiceReferences: vi.fn(),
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

const voiceReference: VoiceReference = {
  emotion: "",
  id: "a",
  lang: "en",
  path: "data/voice/a.wav",
  text: "Saved line",
  trigger_tag: "",
};

const changeSprite = (name: string, index: number, changes: Partial<Character["sprites"][number]>) =>
  server.change(name, {
    sprites: server.row(name).sprites.map((sprite, row) => (row === index ? { ...sprite, ...changes } : sprite)),
  });

const changeReferences = (name: string, items: Partial<VoiceReference>[]) =>
  server.change(name, {
    voice_references: server
      .row(name)
      .voice_references!.map((reference) => ({ ...reference, ...items.find((item) => item.id === reference.id) })),
  });

/** The two places on the page that take a spoken line, each with a save of its own. */
const fields = {
  "a reference voice": {
    changeOnServer: (text: string) => changeReferences("Mika", [{ id: voiceReference.id, text }]),
    save: repository.updateCharacterVoiceReferences,
    saved: () => server.row("Mika").voice_references?.[0].text,
    shown: (page: RenderedCharacterPage) => page.voiceReferences.rowDraftFor(page.ctx.draft.voice_references![0]).text,
    type: (page: RenderedCharacterPage, text: string) =>
      act(() => page.voiceReferences.handleUpdateField(voiceReference, "text", text)),
  },
  "a sprite": {
    changeOnServer: (text: string) => changeSprite("Mika", 1, { voice_text: text }),
    save: repository.saveSpriteVoiceText,
    saved: () => server.row("Mika").sprites[1].voice_text,
    shown: (page: RenderedCharacterPage) => page.ctx.draft.sprites[1].voice_text,
    type: (page: RenderedCharacterPage, text: string) => {
      act(() => page.sprites.setSelectedSpriteIndex(1));
      act(() => page.sprites.updateSelectedSpriteVoiceText(text));
    },
  },
};

/** Makes the next save of a line wait until the test lets it go on, or makes it fail. */
function holdNextSave(save: typeof repository.saveSpriteVoiceText) {
  const gate = pendingReply<void>();
  const answer = save.getMockImplementation()!;
  save.mockImplementationOnce(async (...args: unknown[]) => {
    await gate.promise;
    return answer(...args);
  });
  return {
    fail: () => act(async () => gate.reject(new Error("offline"))),
    finish: () => act(async () => gate.resolve()),
  };
}

beforeEach(() => {
  localStorage.removeItem("shinsekai.character-editor.last");
  vi.resetAllMocks();
  const mika = characterRow("Mika", { voice_references: [voiceReference] });
  mika.sprites[1].voice_text = "Saved line";
  server = createCharacterServer(mika, characterRow("Rin"));
  repository.deleteCharacter.mockImplementation(async (name: string, id?: string) => server.remove(name, id));
  repository.listCharacters.mockImplementation(async () => server.list());
  repository.saveCharacter.mockImplementation(async (character: Character, originalName?: string) =>
    server.save(character, originalName),
  );
  repository.saveSpriteVoiceText.mockImplementation(async (name: string, index: number, voice_text: string) =>
    changeSprite(name, index, { voice_text }),
  );
  repository.saveSpriteVoiceType.mockImplementation(async (name: string, index: number, voice_type: SpriteVoiceType) =>
    changeSprite(name, index, { voice_type }),
  );
  repository.updateCharacterVoiceReferences.mockImplementation(
    async ({ items, name }: { items: VoiceReferenceUpdateItem[]; name: string }) => changeReferences(name, items),
  );
});

afterEach(cleanup);

const leaveAndReturn = {
  "another character was opened": async (page: RenderedCharacterPage) => {
    await page.open("Rin");
    return {
      comeBack: async () => {
        await page.open("Mika");
        return page;
      },
    };
  },
  "the page was left": async (page: RenderedCharacterPage) => {
    page.unmount();
    return { comeBack: () => page.openAgain() };
  },
};

describe.each(Object.entries(fields))("the line of %s that still has the focus", (_field, field) => {
  describe.each(Object.entries(leaveAndReturn))("when %s", (_way, leave) => {
    it("is saved, and is there again before that save has ended", async () => {
      const save = holdNextSave(field.save);
      const former = await renderCharacterPage();
      field.type(former, "Typed line");
      const page = await (await leave(former)).comeBack();
      expect(field.shown(page)).toBe("Typed line");

      await save.finish();
      await waitFor(() => expect(field.saved()).toBe("Typed line"));
      expect(field.save).toHaveBeenCalledTimes(1);
      expect(field.shown(page)).toBe("Typed line");
    });

    it("is there again when that save has failed, and is sent once more", async () => {
      const save = holdNextSave(field.save);
      const former = await renderCharacterPage();
      field.type(former, "Typed line");
      const left = await leave(former);
      await save.fail();
      expect(field.saved()).toBe("Saved line");

      const page = await left.comeBack();
      expect(field.shown(page)).toBe("Typed line");
      await leave(page);
      await waitFor(() => expect(field.saved()).toBe("Typed line"));
      expect(field.save).toHaveBeenCalledTimes(2);
    });

    it("gives way to what is typed after coming back, also while that save is still running", async () => {
      const save = holdNextSave(field.save);
      const former = await renderCharacterPage();
      field.type(former, "First line");
      const page = await (await leave(former)).comeBack();
      field.type(page, "Second line");
      const left = await leave(page);
      await save.finish();
      await waitFor(() => expect(field.save).toHaveBeenCalledTimes(2));
      await waitForAutosave();
      expect(field.saved()).toBe("Second line");
      expect(field.shown(await left.comeBack())).toBe("Second line");
    });

    it("does not hide what the character list has later on", async () => {
      const former = await renderCharacterPage();
      field.type(former, "Typed line");
      const left = await leave(former);
      await waitFor(() => expect(field.saved()).toBe("Typed line"));
      await waitForAutosave();
      field.changeOnServer("Written on the computer");
      await former.reloadList();
      expect(field.shown(await left.comeBack())).toBe("Written on the computer");
    });

    it("is saved along with other text while an earlier save is still running", async () => {
      const gate = pendingReply<void>();
      repository.saveCharacter.mockImplementationOnce(async (character: Character, originalName?: string) => {
        await gate.promise;
        return server.save(character, originalName);
      });
      const former = await renderCharacterPage();
      former.type("First setting.");
      await waitForAutosave();
      former.type("Second setting.");
      field.type(former, "Typed line");
      await leave(former);
      await act(async () => gate.resolve());
      await waitFor(() => expect(server.row("Mika").character_setting).toBe("Second setting."));
      await waitForAutosave();
      expect(server.row("Mika").character_setting).toBe("Second setting.");
      expect(field.saved()).toBe("Typed line");
    });
  });

  it("does not hold back the character that is opened next while its save runs", async () => {
    const save = holdNextSave(field.save);
    const page = await renderCharacterPage();
    field.type(page, "Typed line");
    await page.open("Rin");
    page.type("Typed for Rin.");
    await waitForAutosave();
    expect(server.row("Rin").character_setting).toBe("Typed for Rin.");
    await save.finish();
    await waitFor(() => expect(field.saved()).toBe("Typed line"));
  });

  it("is not sent for a character that has just been deleted", async () => {
    const page = await renderCharacterPage();
    field.type(page, "Typed line");
    act(() => page.ctx.requestCharacterDelete());
    act(() => page.ctx.confirmDeleteCharacter());
    await waitFor(() => expect(page.ctx.data.map((item) => item.name)).toEqual(["Rin"]));
    await waitForAutosave();
    expect(field.save).not.toHaveBeenCalled();
  });
});

it("keeps the voice type of a sprite when text is saved after it", async () => {
  const page = await renderCharacterPage();
  act(() => page.sprites.handleSpriteVoiceTypeChange("preset"));
  await waitFor(() => expect(server.row("Mika").sprites[0].voice_type).toBe("preset"));
  page.type("Typed setting.");
  await waitForAutosave();
  expect(server.row("Mika")).toMatchObject({
    character_setting: "Typed setting.",
    sprites: [{ voice_type: "preset" }, {}],
  });
});

it("leaves a space that has just been typed in one reference voice when the save of another one ends", async () => {
  const otherVoice = { ...voiceReference, id: "b", path: "data/voice/b.wav" };
  server.change("Mika", { voice_references: [voiceReference, otherVoice] });
  const shownText = (row: number) => page.voiceReferences.rowDraftFor(page.ctx.draft.voice_references![row]).text;
  const save = holdNextSave(repository.updateCharacterVoiceReferences);
  const former = await renderCharacterPage();
  fields["a reference voice"].type(former, "First line");
  const page = await former.openAgain();
  act(() => page.voiceReferences.handleUpdateField(otherVoice, "text", "Saved line "));
  await save.finish();
  await waitFor(() => expect(page.ctx.draft.voice_references![0].text).toBe("First line"));
  expect(shownText(0)).toBe("First line");
  expect(shownText(1)).toBe("Saved line ");
  expect(page.voiceReferences.dirtyCount).toBe(0);
});
