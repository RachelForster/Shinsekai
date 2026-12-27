import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Character } from "../../../entities/config/types";
import { resetPlatformForModeSwitch } from "../../../shared/platform/platform";
import { sampleConfig } from "../../../shared/platform/sampleData";
import { renderCharacterPage, waitForAutosave } from "./characterPageHarness";
import { characterRow, createCharacterServer, pendingReply, type CharacterServer } from "./characterPageServer";

const repository = vi.hoisted(() => ({
  autoLabelCharacterSprites: vi.fn(),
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
  return { finish: () => act(async () => gate.resolve()) };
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

describe("the character page after it was left and opened again", () => {
  const NEW_TAGS = "Sprite 1: calm\nSprite 2: tired\n";

  async function leaveDuringAutoLabel() {
    const page = await renderCharacterPage();
    const reply = pendingReply<{ tags: string }>();
    repository.autoLabelCharacterSprites.mockImplementationOnce(() => reply.promise);
    act(() => page.sprites.handleAutoLabel());
    await waitFor(() => expect(repository.autoLabelCharacterSprites).toHaveBeenCalledOnce());
    page.type("Typed before leaving.");
    return {
      finish: () =>
        act(async () => reply.resolve({ tags: server.change("Mika", { emotion_tags: NEW_TAGS }).emotion_tags })),
      page: await page.openAgain(),
    };
  }

  it("shows what was typed while a job runs, and saves it after the job", async () => {
    const { finish, page } = await leaveDuringAutoLabel();
    expect(page.ctx.draft.character_setting).toBe("Typed before leaving.");
    await waitForAutosave();
    expect(sentSettings()).toEqual([]);
    await finish();
    await waitForAutosave();
    expect(server.row("Mika")).toMatchObject({ character_setting: "Typed before leaving.", emotion_tags: NEW_TAGS });
  });

  it("does not put the earlier text over what is typed then", async () => {
    const { finish, page } = await leaveDuringAutoLabel();
    page.type("Typed after coming back.");
    await finish();
    await waitForAutosave();
    await waitForAutosave();
    expect(sentSettings()).toEqual(["Typed after coming back."]);
    expect(page.ctx.draft.character_setting).toBe("Typed after coming back.");
  });

  it("keeps what is typed in another field while the earlier text is still being saved", async () => {
    const former = await renderCharacterPage();
    const save = slowSave();
    former.type("Typed first.");
    await waitForAutosave();
    former.type("Typed second.");
    const page = await former.openAgain();
    expect(page.ctx.draft.character_setting).toBe("Typed second.");
    act(() => page.ctx.updateField("color", "#112233"));
    await waitForAutosave();
    await save.finish();
    await waitForAutosave();
    await waitForAutosave();
    expect(server.row("Mika")).toMatchObject({ character_setting: "Typed second.", color: "#112233" });
    expect(page.ctx.draft).toMatchObject({ character_setting: "Typed second.", color: "#112233" });
  });

  it("saves text that is put back while the earlier text is still being saved", async () => {
    const former = await renderCharacterPage();
    const save = slowSave();
    former.type("A mistake.");
    await waitForAutosave();
    const page = await (await former.openAgain()).openAgain();
    page.type("About Mika.");
    await save.finish();
    await waitForAutosave();
    await waitForAutosave();
    expect(server.row("Mika").character_setting).toBe("About Mika.");
    expect(page.ctx.draft.character_setting).toBe("About Mika.");
  });

  it.each([
    { dirty: "nameDirty", field: "name", renamed: "Miko" },
    { dirty: "spritePrefixDirty", field: "sprite_prefix", renamed: "miko" },
  ] as const)(
    "shows the new $field once that is saved, and keeps what was typed meanwhile",
    async ({ dirty, field, renamed }) => {
      const former = await renderCharacterPage();
      const save = slowSave();
      act(() => former.ctx.updateField(field, renamed));
      act(() => former.ctx.confirmIdentityField(field));
      if (field === "name") {
        // The setting has the former name in it.
        act(() => former.ctx.confirmRenameKeepText());
      }
      await waitFor(() => expect(repository.saveCharacter).toHaveBeenCalledOnce());
      const page = await former.openAgain();
      page.type("Typed after coming back.");
      await save.finish();
      await waitFor(() => expect(page.ctx.selected?.[field]).toBe(renamed));
      expect(page.ctx.draft[field]).toBe(renamed);
      expect(page.ctx[dirty]).toBe(false);
      await waitForAutosave();
      expect(server.list()[0]).toMatchObject({ character_setting: "Typed after coming back.", [field]: renamed });
    },
  );

  it("does not bring text for the characters of one computer to those of another", async () => {
    const former = await renderCharacterPage();
    repository.saveCharacter.mockRejectedValueOnce(new Error("offline"));
    former.type("Typed on the first computer.");
    await waitForAutosave();
    former.unmount();
    act(() => resetPlatformForModeSwitch());
    const page = await former.openAgain();
    await waitForAutosave();
    expect(page.ctx.draft.character_setting).toBe("About Mika.");
    expect(server.row("Mika").character_setting).toBe("About Mika.");
  });
});
