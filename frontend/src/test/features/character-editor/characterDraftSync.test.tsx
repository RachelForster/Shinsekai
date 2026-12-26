import type { ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Character } from "../../../entities/config/types";
import { useCharacterPageController } from "../../../features/character-editor/controllers/useCharacterPageController";
import { useCharacterSpritesController } from "../../../features/character-editor/controllers/useCharacterSpritesController";
import { useCharacterVoiceReferencesController } from "../../../features/character-editor/controllers/useCharacterVoiceReferencesController";
import { I18nProvider } from "../../../shared/i18n";
import { sampleConfig } from "../../../shared/platform/sampleData";
import { ToastProvider } from "../../../shared/ui";
import { characterRow, createCharacterServer, pendingReply, type CharacterServer } from "./characterPageServer";

const repository = vi.hoisted(() => ({
  importCharacters: vi.fn(),
  listCharacters: vi.fn(),
  saveCharacter: vi.fn(),
  saveCharacterSpriteGroups: vi.fn(),
  uploadCharacterSprites: vi.fn(),
  uploadCharacterVoiceReferences: vi.fn(),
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

function usePage() {
  const ctx = useCharacterPageController();
  return {
    ctx,
    sprites: useCharacterSpritesController(ctx),
    voiceReferences: useCharacterVoiceReferencesController(ctx),
  };
}

/** The page of someone who has no character yet. */
async function renderFirstForm() {
  const page = renderPage();
  await waitFor(() => expect(page.ctx.isLoading).toBe(false));
  return page;
}

async function renderCharacterPage(name = "Mika") {
  const page = renderPage();
  await waitFor(() => expect(page.ctx.data.length).toBeGreaterThan(0));
  act(() => page.ctx.selectExistingCharacter(name));
  await waitFor(() => expect(page.ctx.draft.name).toBe(name));
  return page;
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <I18nProvider language="en">{children}</I18nProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
  const { result } = renderHook(usePage, { wrapper });
  return {
    get ctx() {
      return result.current.ctx;
    },
    get sprites() {
      return result.current.sprites;
    },
    /** Loads the list again, and waits until the page has been told. */
    refetch: () =>
      act(async () => {
        await client.invalidateQueries({ queryKey: ["characters"] });
        await new Promise((resolve) => setTimeout(resolve, 10));
      }),
    startForm(formName: string) {
      act(() => result.current.ctx.startCreatingCharacter());
      act(() => result.current.ctx.updateField("name", formName));
    },
    type: (setting: string) => act(() => result.current.ctx.updateField("character_setting", setting)),
    get voiceReferences() {
      return result.current.voiceReferences;
    },
  };
}

async function waitForAutosave() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 750)));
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

describe("a newer character list", () => {
  it("reaches the open character, and does not start a save by itself", async () => {
    const page = await renderCharacterPage();
    server.change("Mika", {
      character_setting: "Rewritten on the computer.",
      emotion_tags: "Sprite 1: mika happy\nSprite 2: mika sad\nSprite 3: new\n",
      pronunciation_map: { Mika: "mee-ka" },
      sprites: [...server.row("Mika").sprites, { path: "data/sprite/mika/3.png" }],
    });

    await page.refetch();

    expect(page.ctx.draft).toEqual(server.row("Mika"));
    expect(page.ctx.pronunciationText).toContain("mee-ka");
    await waitForAutosave();
    expect(repository.saveCharacter).not.toHaveBeenCalled();
  });

  it("leaves what is typed and not saved yet, and brings the rest", async () => {
    const page = await renderCharacterPage();
    page.type("Typed on the phone.");
    server.change("Mika", { character_setting: "Rewritten on the computer.", color: "#112233" });

    await page.refetch();

    expect(page.ctx.draft).toMatchObject({ character_setting: "Typed on the phone.", color: "#112233" });
    await waitForAutosave();
    expect(server.row("Mika")).toMatchObject({ character_setting: "Typed on the phone.", color: "#112233" });
  });

  it.each([
    ["typed after it", "Second version."],
    ["put back to what it was before", "About Mika."],
  ])("does not take a save that is on its way for a newer text than the one %s", async (_case, latest) => {
    const page = await renderCharacterPage();
    const reply = pendingReply<Character>();
    repository.saveCharacter.mockImplementationOnce((character: Character) => {
      server.save(character);
      return reply.promise;
    });
    page.type("First version.");
    await waitForAutosave();
    expect(repository.saveCharacter).toHaveBeenCalledOnce();
    page.type(latest);

    // The list already has the first version; the page has not heard back about it yet.
    await page.refetch();
    expect(page.ctx.draft.character_setting).toBe(latest);

    await act(async () => reply.resolve(server.row("Mika")));
    await waitForAutosave();
    expect(page.ctx.draft.character_setting).toBe(latest);
    expect(server.row("Mika").character_setting).toBe(latest);
  });

  it("still saves a written persona that the server did not store itself", async () => {
    const page = await renderCharacterPage();
    act(() =>
      page.ctx.syncGeneratedSetting({
        characterSetting: "Written by the assistant.",
        committedName: "Mika",
        identityEpoch: page.ctx.tryBeginAiAction()?.identityEpoch ?? 0,
        name: "Mika",
        sourceKey: page.ctx.selectedCharacterKey,
        wasCreating: false,
      }),
    );
    expect(page.ctx.draft.character_setting).toBe("Written by the assistant.");

    await page.refetch();
    expect(page.ctx.draft.character_setting).toBe("Written by the assistant.");
  });

  it("does not bring back what a reply has replaced while it was on its way", async () => {
    const page = await renderCharacterPage();
    const before = server.list();
    const slowList = pendingReply<Character[]>();
    repository.listCharacters.mockImplementationOnce(() => slowList.promise);
    act(() => page.ctx.invalidateCharacters());
    repository.saveCharacterSpriteGroups.mockImplementation(async () =>
      server.change("Mika", { default_sprite_group: "winter", sprite_groups: ["winter"] }),
    );

    act(() => page.sprites.handleApplySpriteGroups({ defaultSpriteGroup: "winter" }));
    await waitFor(() => expect(page.ctx.draft.default_sprite_group).toBe("winter"));
    await act(async () => slowList.resolve(before));
    await waitForAutosave();

    expect(page.ctx.draft.default_sprite_group).toBe("winter");
    expect(page.ctx.selected?.default_sprite_group).toBe("winter");
  });
});

describe("the very first character", () => {
  it("keeps the text that is typed while its voice files are uploaded", async () => {
    server = createCharacterServer();
    const page = await renderFirstForm();
    act(() => page.ctx.updateField("name", "Sora"));
    const reply = pendingReply<Character>();
    repository.uploadCharacterVoiceReferences.mockImplementationOnce(() => reply.promise);
    act(() => page.voiceReferences.handleUploadPaths(["D:/new/hello.wav"]));
    await waitFor(() => expect(repository.uploadCharacterVoiceReferences).toHaveBeenCalledOnce());
    page.type("Typed during the upload.");
    const voice_references = [{ emotion: "", id: "v1", lang: "", path: "hello.wav", text: "", trigger_tag: "" }];
    await act(async () => reply.resolve(server.change("Sora", { voice_references })));

    await waitFor(() => expect(page.ctx.currentCharacterName).toBe("Sora"));
    expect(page.ctx.draft).toMatchObject({ character_setting: "Typed during the upload.", voice_references });
    await waitForAutosave();
    expect(server.row("Sora").character_setting).toBe("Typed during the upload.");
  });
});

describe("a character made from the new-character form", () => {
  it("does not take the place of a second form, or of a character opened meanwhile", async () => {
    const page = await renderCharacterPage();
    page.startForm("Sora");
    const reply = pendingReply<Character>();
    repository.uploadCharacterSprites.mockImplementationOnce(() => reply.promise);
    act(() => page.sprites.uploadSprites(["D:/new/1.png"]));
    await waitFor(() => expect(repository.uploadCharacterSprites).toHaveBeenCalledOnce());

    act(() => page.ctx.selectExistingCharacter("Rin"));
    page.startForm("Yuki");
    await act(async () => reply.resolve(server.change("Sora", { sprites: [{ path: "data/sprite/sora/1.png" }] })));

    await waitFor(() => expect(page.ctx.data.map((item) => item.name)).toContain("Sora"));
    expect(page.ctx.isCreating).toBe(true);
    expect(page.ctx.draft).toMatchObject({ name: "Yuki", sprites: [] });
  });

  it("opens in its form's place and keeps the text typed while it was being saved", async () => {
    const page = await renderCharacterPage();
    page.startForm("Sora");
    const reply = pendingReply<void>();
    repository.saveCharacter.mockImplementationOnce(async (character: Character) => {
      await reply.promise;
      return server.save(character);
    });
    act(() => page.ctx.saveDraft());
    await waitFor(() => expect(repository.saveCharacter).toHaveBeenCalledOnce());
    page.type("Typed while saving.");
    await act(async () => reply.resolve());

    await waitFor(() => expect(page.ctx.isCreating).toBe(false));
    expect(page.ctx.currentCharacterName).toBe("Sora");
    expect(page.ctx.draft).toMatchObject({ character_setting: "Typed while saving.", id: "id-sora" });
    await waitForAutosave();
    expect(server.row("Sora").character_setting).toBe("Typed while saving.");
  });
});

describe("an import", () => {
  const importSora = (page: Awaited<ReturnType<typeof renderCharacterPage>>, options?: { open: boolean }) => {
    const reply = pendingReply<void>();
    repository.importCharacters.mockImplementationOnce(async () => {
      await reply.promise;
      return [server.save(characterRow("Sora"))];
    });
    act(() => page.ctx.importCharacters(["D:/packs/sora.char"], options));
    return () => act(async () => reply.resolve());
  };

  it("opens the new character when the page still shows what it was started from", async () => {
    const page = await renderCharacterPage();
    const finish = importSora(page);
    await waitFor(() => expect(repository.importCharacters).toHaveBeenCalledOnce());
    await finish();
    await waitFor(() => expect(page.ctx.draft.name).toBe("Sora"));
  });

  it.each([
    ["another character is open by then", undefined],
    ["it was started from the list on a phone", { open: false }],
  ])("only adds the character to the list when %s", async (_case, options) => {
    const page = await renderCharacterPage();
    const finish = importSora(page, options);
    await waitFor(() => expect(repository.importCharacters).toHaveBeenCalledOnce());
    if (!options) {
      act(() => page.ctx.selectExistingCharacter("Rin"));
    }
    const open = page.ctx.currentCharacterName;
    page.type("Typed during the import.");
    await finish();

    await waitFor(() => expect(page.ctx.data.map((item) => item.name)).toContain("Sora"));
    expect(page.ctx.currentCharacterName).toBe(open);
    expect(page.ctx.draft).toMatchObject({ character_setting: "Typed during the import.", name: open });
    await waitForAutosave();
    expect(server.row(open).character_setting).toBe("Typed during the import.");
  });
});
