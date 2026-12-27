import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Character, VoiceReference } from "../../../entities/config/types";
import { MODEL_SECTION_ID } from "../../../features/character-editor/controllers/useCharacterBusyLeases";
import { sampleConfig } from "../../../shared/platform/sampleData";
import type { VoiceReferenceUpdateItem } from "../../../shared/platform/types";
import { CROP, renderCharacterPage, waitForAutosave, type RenderedCharacterPage } from "./characterPageHarness";
import { characterRow, createCharacterServer, pendingReply, type CharacterServer } from "./characterPageServer";

const repository = vi.hoisted(() => ({
  deleteCharacter: vi.fn(),
  listCharacters: vi.fn(),
  saveCharacter: vi.fn(),
  saveSpriteVoiceText: vi.fn(),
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

const voiceReference = (id: string): VoiceReference => ({
  emotion: "",
  id,
  lang: "en",
  path: `data/voice/${id}.wav`,
  text: "Hi",
  trigger_tag: "",
});

beforeEach(() => {
  localStorage.removeItem("shinsekai.character-editor.last");
  vi.resetAllMocks();
  server = createCharacterServer(
    characterRow("Mika", {
      character_setting: "Old text.",
      voice_references: [voiceReference("a"), voiceReference("b")],
    }),
    characterRow("Rin"),
  );
  repository.deleteCharacter.mockImplementation(async (name: string, id?: string) => server.remove(name, id));
  repository.listCharacters.mockImplementation(async () => server.list());
  repository.saveCharacter.mockImplementation(async (character: Character, originalName?: string) =>
    server.save(character, originalName),
  );
  repository.updateCharacterVoiceReferences.mockImplementation(
    async ({ items, name }: { items: VoiceReferenceUpdateItem[]; name: string }) =>
      server.change(name, {
        voice_references: server
          .row(name)
          .voice_references?.map((row) => ({ ...row, ...items.find((item) => item.id === row.id) })),
      }),
  );
});

afterEach(cleanup);

describe("a finished model job", () => {
  const avatars = {
    l2d: { emotion_tags: "", model_path: "/models/new.model3.json", sprites: [{ path: "/models/happy.json" }] },
  };
  const confirms = {
    "a crop": (page: RenderedCharacterPage) => page.saveCrop(),
    "a new name": (page: RenderedCharacterPage) => {
      act(() => page.ctx.updateField("name", "Sora"));
      act(() => page.ctx.confirmIdentityField("name"));
    },
    "a new sprite prefix": (page: RenderedCharacterPage) => {
      act(() => page.ctx.updateField("sprite_prefix", "sora"));
      act(() => page.ctx.confirmIdentityField("sprite_prefix"));
    },
  };

  it.each(Object.entries(confirms))("is not undone by %s that was confirmed while it ran", async (what, confirm) => {
    const page = await renderCharacterPage();
    const job = page.ctx.beginSectionBusy(MODEL_SECTION_ID);
    // The server works on one after the other: whatever is sent during the job comes after it.
    const saved = server.change("Mika", { avatar_type: "l2d", avatars });
    confirm(page);
    await waitForAutosave();
    await act(async () => {
      page.ctx.syncModelStateCharacter(saved);
      job.release();
    });
    await waitFor(() => expect(repository.saveCharacter).toHaveBeenCalledTimes(1));
    expect(repository.saveCharacter.mock.calls[0][0]).toMatchObject({ avatar_type: "l2d", avatars });
    await waitForAutosave();
    const row = server.list().find((item) => item.id === "id-mika")!;
    expect(row).toMatchObject({ avatar_type: "l2d", avatars });
    expect(row).toMatchObject(
      what === "a crop"
        ? { sprites: [{ portrait_crop: CROP }, {}] }
        : what === "a new name"
          ? { name: "Sora" }
          : { sprite_prefix: "sora" },
    );
  });
});

it("keeps a format that was picked by hand right before a new name was confirmed", async () => {
  server.change("Mika", { avatar_type: "l2d" });
  const page = await renderCharacterPage();
  act(() => page.ctx.updateField("avatar_type", "static"));
  act(() => page.ctx.updateField("name", "Sora"));
  act(() => page.ctx.confirmIdentityField("name"));
  await waitFor(() => expect(server.list().map((item) => item.name)).toContain("Sora"));
  expect(server.row("Sora").avatar_type).toBe("static");
});

it("saves the voice line of a second sprite that is typed before the first one is saved", async () => {
  const first = pendingReply<void>();
  const saveLine = async (name: string, index: number, voice_text: string) =>
    server.change(name, {
      sprites: server.row(name).sprites.map((sprite, row) => (row === index ? { ...sprite, voice_text } : sprite)),
    });
  repository.saveSpriteVoiceText.mockImplementation(saveLine).mockImplementationOnce(async (...line) => {
    await first.promise;
    return saveLine(...(line as Parameters<typeof saveLine>));
  });
  const page = await renderCharacterPage();
  const type = (index: number, text: string) => {
    act(() => page.sprites.setSelectedSpriteIndex(index));
    act(() => page.sprites.updateSelectedSpriteVoiceText(text));
    act(() => page.sprites.saveSelectedSpriteVoiceText(text));
  };
  type(0, "First line");
  type(1, "Second line");
  act(() => page.sprites.saveSelectedSpriteVoiceText("Second line"));
  await page.open("Rin");
  await act(async () => first.resolve());
  await waitFor(() =>
    expect(server.row("Mika").sprites.map((sprite) => sprite.voice_text)).toEqual(["First line", "Second line"]),
  );
  expect(repository.saveSpriteVoiceText).toHaveBeenCalledTimes(2);
});

describe("a voice reference row that still has the focus", () => {
  const texts = (name = "Mika") => server.row(name).voice_references?.map((row) => row.text);
  const type = (page: RenderedCharacterPage, text: string) =>
    act(() => page.voiceReferences.handleUpdateField(voiceReference("a"), "text", text));

  it.each([
    ["the page is left", async (page: RenderedCharacterPage) => page.unmount()],
    ["another character is opened", (page: RenderedCharacterPage) => page.open("Rin")],
  ])("is saved when %s", async (_what, leave) => {
    const page = await renderCharacterPage();
    type(page, "Typed line");
    await leave(page);
    await waitFor(() => expect(texts()).toEqual(["Typed line", "Hi"]));
    expect(repository.updateCharacterVoiceReferences).toHaveBeenCalledTimes(1);
  });

  it("is not sent for a character that has just been deleted", async () => {
    const page = await renderCharacterPage();
    type(page, "Typed line");
    act(() => page.ctx.requestCharacterDelete());
    act(() => page.ctx.confirmDeleteCharacter());
    await waitFor(() => expect(page.ctx.data.map((item) => item.name)).toEqual(["Rin"]));
    await waitForAutosave();
    expect(repository.updateCharacterVoiceReferences).not.toHaveBeenCalled();
  });
});
