import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Character } from "../../../entities/config/types";
import { sampleConfig } from "../../../shared/platform/sampleData";
import { renderCharacterPage, waitForAutosave, type RenderedCharacterPage } from "./characterPageHarness";
import { characterRow, createCharacterServer, pendingReply, type CharacterServer } from "./characterPageServer";

const repository = vi.hoisted(() => ({
  annotateCharacterVoiceReferences: vi.fn(),
  autoLabelCharacterSprites: vi.fn(),
  deleteCharacter: vi.fn(),
  generateCharacterSetting: vi.fn(),
  listCharacters: vi.fn(),
  resetSelfPersona: vi.fn(),
  saveCharacter: vi.fn(),
  saveCharacterSpriteGroups: vi.fn(),
  smartPickCharacterVoiceReferences: vi.fn(),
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

describe("text typed in a character while a job runs for it", () => {
  const NEW_TAGS = "Sprite 1: calm\nSprite 2: tired\n";

  async function startAutoLabel() {
    const page = await renderCharacterPage();
    const reply = pendingReply<{ tags: string }>();
    repository.autoLabelCharacterSprites.mockImplementationOnce(() => reply.promise);
    act(() => page.sprites.handleAutoLabel());
    await waitFor(() => expect(repository.autoLabelCharacterSprites).toHaveBeenCalledOnce());
    return {
      fail: () => act(async () => reply.reject(new Error("offline"))),
      finish: () =>
        act(async () => reply.resolve({ tags: server.change("Mika", { emotion_tags: NEW_TAGS }).emotion_tags })),
      page,
    };
  }

  it("is saved after the job when another character was opened, together with what the job changed", async () => {
    const { finish, page } = await startAutoLabel();
    page.type("Typed during the job.");
    await page.open("Rin");
    await waitForAutosave();
    expect(repository.saveCharacter).not.toHaveBeenCalled();

    await finish();
    await waitForAutosave();

    expect(server.row("Mika")).toMatchObject({ character_setting: "Typed during the job.", emotion_tags: NEW_TAGS });
    expect(page.listed("Mika")).toMatchObject({ character_setting: "Typed during the job.", emotion_tags: NEW_TAGS });
    expect(repository.saveCharacter).toHaveBeenCalledOnce();
    expect(page.ctx.currentCharacterName).toBe("Rin");
    expect(page.ctx.draft).toEqual(characterRow("Rin"));

    await page.open("Mika");
    expect(page.ctx.draft).toEqual(server.row("Mika"));
  });

  it("is saved when the job fails", async () => {
    const { fail, page } = await startAutoLabel();
    page.type("Typed during the job.");
    await page.open("Rin");
    await fail();
    await waitForAutosave();
    const { emotion_tags, sprites } = characterRow("Mika");
    expect(server.row("Mika")).toMatchObject({ character_setting: "Typed during the job.", emotion_tags, sprites });
  });

  it("is on screen again when the character is opened before the job ends", async () => {
    const { finish, page } = await startAutoLabel();
    page.type("Typed during the job.");
    await page.open("Rin");
    await page.open("Mika");
    expect(page.ctx.draft.character_setting).toBe("Typed during the job.");

    await finish();
    await waitForAutosave();
    expect(page.ctx.draft).toMatchObject({ character_setting: "Typed during the job.", emotion_tags: NEW_TAGS });
    expect(server.row("Mika")).toMatchObject({ character_setting: "Typed during the job.", emotion_tags: NEW_TAGS });
    expect(repository.saveCharacter).toHaveBeenCalledOnce();
  });

  it("is saved after the job when the page was left altogether", async () => {
    const { finish, page } = await startAutoLabel();
    page.type("Typed during the job.");
    page.unmount();
    await finish();
    await waitForAutosave();
    expect(server.row("Mika")).toMatchObject({ character_setting: "Typed during the job.", emotion_tags: NEW_TAGS });
  });

  it("is saved when it was typed right before the job began", async () => {
    const page = await renderCharacterPage();
    const reply = pendingReply<Character>();
    repository.saveCharacterSpriteGroups.mockImplementationOnce(() => reply.promise);
    page.type("Typed right before.");
    act(() => page.sprites.handleApplySpriteGroups({ defaultSpriteGroup: "winter" }));
    await waitFor(() => expect(repository.saveCharacterSpriteGroups).toHaveBeenCalledOnce());
    await page.open("Rin");
    await act(async () =>
      reply.resolve(server.change("Mika", { default_sprite_group: "winter", sprite_groups: ["winter"] })),
    );
    await waitForAutosave();
    expect(server.row("Mika")).toMatchObject({
      character_setting: "Typed right before.",
      default_sprite_group: "winter",
      sprite_groups: ["winter"],
    });
  });

  it("does not bring back a persona that the assistant has rewritten meanwhile", async () => {
    const page = await renderCharacterPage();
    const reply = pendingReply<object>();
    repository.generateCharacterSetting.mockImplementationOnce(() => reply.promise);
    act(() => page.personality.generateSetting());
    await waitFor(() => expect(repository.generateCharacterSetting).toHaveBeenCalledOnce());
    page.type("Typed over.");
    act(() => page.ctx.updateField("color", "#112233"));
    await page.open("Rin");
    await act(async () =>
      reply.resolve({ characterBrief: "Brief.", characterSetting: "Written by the assistant.", message: "", ok: true }),
    );
    await waitForAutosave();
    expect(server.row("Mika")).toMatchObject({
      character_brief: "Brief.",
      character_setting: "Written by the assistant.",
      color: "#112233",
    });
  });

  it("is saved when it was typed while the character was being renamed", async () => {
    const page = await renderCharacterPage();
    act(() => page.ctx.updateField("character_setting", "Mika likes tea."));
    act(() => page.ctx.updateField("name", "Mikasa"));
    act(() => page.ctx.confirmIdentityField("name"));
    expect(page.ctx.pendingRenameText).not.toBeNull();
    const rename = slowSave();
    act(() => page.ctx.confirmRenameReplaceText());
    await waitFor(() => expect(sentSettings()).toEqual(["Mikasa likes tea."]));
    act(() => page.ctx.updateField("color", "#112233"));
    await page.open("Rin");
    await rename.finish();
    await waitForAutosave();
    expect(server.row("Mikasa")).toMatchObject({ character_setting: "Mikasa likes tea.", color: "#112233" });
    expect(server.list()).toHaveLength(2);
  });

  it("goes along with a character that only gets its id from the save that a rename waits for", async () => {
    server = createCharacterServer(characterRow("Mika", { id: undefined }), characterRow("Rin"));
    const page = await renderCharacterPage();
    const save = slowSave();
    page.type("Typed first.");
    await waitForAutosave();
    act(() => page.ctx.updateField("name", "Sora"));
    act(() => page.ctx.confirmIdentityField("name"));
    page.type("Typed second.");
    await save.finish();
    await waitFor(() => expect(page.ctx.currentCharacterName).toBe("Sora"));
    await waitForAutosave();
    expect(server.row("Sora")).toMatchObject({ character_setting: "Typed second.", id: "id-mika" });
    expect(server.list()).toHaveLength(2);
    expect(page.ctx.draft).toMatchObject({ character_setting: "Typed second.", id: "id-mika", name: "Sora" });
  });

  it("stays with its sprites when a new sprite prefix moves their files", async () => {
    const page = await renderCharacterPage();
    act(() => page.ctx.updateField("sprite_prefix", "moved"));
    const gate = pendingReply<void>();
    repository.saveCharacter.mockImplementationOnce(async (character: Character, originalName?: string) => {
      await gate.promise;
      const sprites = character.sprites.map((sprite) => ({
        ...sprite,
        path: sprite.path.replace("/mika/", "/moved/"),
      }));
      return server.save({ ...character, sprites }, originalName);
    });
    act(() => page.ctx.confirmIdentityField("sprite_prefix"));
    await waitFor(() => expect(repository.saveCharacter).toHaveBeenCalledOnce());
    act(() => page.sprites.updateSpriteTag(1, "typed tag"));
    act(() => page.sprites.updateSelectedSpriteVoiceText("Typed line"));
    await act(async () => gate.resolve());

    await waitFor(() => expect(page.ctx.draft.sprites[0].path).toBe("data/sprite/moved/1.png"));
    expect(page.ctx.draft.sprites[0].voice_text).toBe("Typed line");
    expect(page.ctx.draft.emotion_tags).toMatch(/mika happy\n.*typed tag\n$/);
    await waitForAutosave();
    expect(server.row("Mika")).toMatchObject({ emotion_tags: page.ctx.draft.emotion_tags, sprite_prefix: "moved" });
    expect(server.row("Mika").sprites[1].path).toBe("data/sprite/moved/2.png");
  });

  it.each([
    [
      "annotate",
      "annotateCharacterVoiceReferences",
      (page: RenderedCharacterPage) => act(() => page.voiceReferences.handleSmartAnnotate()),
    ],
    [
      "smart-pick",
      "smartPickCharacterVoiceReferences",
      (page: RenderedCharacterPage) => {
        act(() => page.voiceReferences.setSmartPickFolderPath("D:/voices"));
        act(() => page.voiceReferences.handleConfirmSmartPick());
      },
    ],
  ] as const)("is not replaced by the older one in a %s result from before a rename", async (_case, request, start) => {
    const voice_references = [{ emotion: "", id: "v1", lang: "en", path: "v1.wav", text: "Hi", trigger_tag: "" }];
    server.change("Mika", { voice_references });
    const page = await renderCharacterPage();
    const reply = pendingReply<object>();
    repository[request].mockImplementationOnce(() => reply.promise);
    start(page);
    await waitFor(() => expect(repository[request]).toHaveBeenCalledOnce());
    const changed = [{ ...voice_references[0], emotion: "calm" }];
    const character = server.change("Mika", { voice_references: changed });
    repository.saveCharacter.mockImplementationOnce(async (saved: Character, originalName?: string) =>
      server.save({ ...saved, voice_references: changed }, originalName),
    );
    page.type("Typed during the task.");
    act(() => page.ctx.updateField("name", "Sora"));
    act(() => page.ctx.confirmIdentityField("name"));
    await waitFor(() => expect(page.ctx.currentCharacterName).toBe("Sora"));
    repository.listCharacters.mockImplementation(() => new Promise(() => {}));

    await act(async () =>
      reply.resolve({
        annotatedCount: 1,
        character,
        emotionBuckets: [],
        failedCount: 0,
        pickedCount: 1,
        skippedCount: 0,
      }),
    );
    await waitFor(() => expect(page.ctx.draft.voice_references).toEqual(changed));
    expect(page.ctx.draft).toMatchObject({ character_setting: "Typed during the task.", name: "Sora" });
    expect(page.listed("Sora")).toMatchObject({ character_setting: "Typed during the task." });
  });

  it.each([
    ["is saved when the character could not be deleted", true],
    ["is dropped with the character", false],
  ])("%s", async (_case, locked) => {
    const page = await renderCharacterPage();
    const reply = pendingReply<void>();
    repository.deleteCharacter.mockImplementationOnce(() => reply.promise);
    page.type("Typed right before.");
    act(() => page.ctx.requestCharacterDelete());
    act(() => page.ctx.confirmDeleteCharacter());
    await waitFor(() => expect(repository.deleteCharacter).toHaveBeenCalledOnce());
    await page.open("Rin");
    if (locked) {
      await act(async () => reply.reject(new Error("The character is locked.")));
    } else {
      server = createCharacterServer(characterRow("Rin"));
      await act(async () => reply.resolve());
    }
    await waitForAutosave();
    expect(sentSettings()).toEqual(locked ? ["Typed right before."] : []);
    expect(page.ctx.data.map((item) => item.name)).toEqual(locked ? ["Mika", "Rin"] : ["Rin"]);
  });

  it("does not come back with a character of the same id that is added after a batch delete", async () => {
    const page = await renderCharacterPage();
    repository.deleteCharacter.mockResolvedValue(undefined);
    page.type("Typed right before.");
    const mika = page.ctx.selected as Character;
    server = createCharacterServer(characterRow("Rin"));
    await act(async () => void (await page.batchDelete([mika])));
    await waitFor(() => expect(page.ctx.draft.name).toBe("Rin"));
    server.save(characterRow("Mika"));
    act(() => page.ctx.invalidateCharacters());
    await waitFor(() => expect(page.listed("Mika")).toBeDefined());

    await page.open("Mika");
    expect(page.ctx.draft).toEqual(characterRow("Mika"));
    await waitForAutosave();
    expect(repository.saveCharacter).not.toHaveBeenCalled();
  });

  it("does not come back into a persona that was put back to its preset", async () => {
    server = createCharacterServer(characterRow("Mika", { id: "__self__", is_builtin: true }), characterRow("Rin"));
    const page = await renderCharacterPage();
    const reply = pendingReply<{ character: Character; filesRemain: boolean }>();
    repository.resetSelfPersona.mockImplementationOnce(() => reply.promise);
    page.type("Typed right before.");
    act(() => page.ctx.selfPersonaReset.request());
    act(() => page.ctx.selfPersonaReset.confirm());
    await waitFor(() => expect(repository.resetSelfPersona).toHaveBeenCalledOnce());
    await page.open("Rin");
    await act(async () =>
      reply.resolve({ character: server.change("Mika", { character_setting: "Preset." }), filesRemain: false }),
    );
    await waitForAutosave();
    expect(server.row("Mika").character_setting).toBe("Preset.");
    await page.open("Mika");
    expect(page.ctx.draft.character_setting).toBe("Preset.");
  });
});
