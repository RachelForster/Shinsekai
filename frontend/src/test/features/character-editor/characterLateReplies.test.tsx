import type { ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Character } from "../../../entities/config/types";
import { useCharacterPageController } from "../../../features/character-editor/controllers/useCharacterPageController";
import { useCharacterSpritesController } from "../../../features/character-editor/controllers/useCharacterSpritesController";
import { I18nProvider } from "../../../shared/i18n";
import { sampleConfig } from "../../../shared/platform/sampleData";
import { ToastProvider } from "../../../shared/ui";
import { characterRow, createCharacterServer, pendingReply, type CharacterServer } from "./characterPageServer";

const repository = vi.hoisted(() => ({
  autoLabelCharacterSprites: vi.fn(),
  deleteAllCharacterSprites: vi.fn(),
  deleteCharacterSprite: vi.fn(),
  deleteSpriteVoice: vi.fn(),
  importCharacters: vi.fn(),
  listCharacters: vi.fn(),
  saveCharacter: vi.fn(),
  saveCharacterEmotionTags: vi.fn(),
  saveCharacterSpriteGroups: vi.fn(),
  saveSpriteVoiceText: vi.fn(),
  uploadCharacterSprites: vi.fn(),
  uploadSpriteVoice: vi.fn(),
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
  return { ctx, sprites: useCharacterSpritesController(ctx) };
}

function renderCharacterPage() {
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
    /** What the page's character list holds for a character. */
    listed: (name: string) =>
      client.getQueryData<Character[]>(["characters"])?.find((item) => item.name === name) as Character,
    async open(name: string) {
      await waitFor(() => expect(result.current.ctx.data.some((item) => item.name === name)).toBe(true));
      act(() => result.current.ctx.selectExistingCharacter(name));
      await waitFor(() => expect(result.current.ctx.draft.name).toBe(name));
    },
    get page() {
      return result.current;
    },
    type(setting: string) {
      act(() => result.current.ctx.updateField("character_setting", setting));
    },
  };
}

type RenderedPage = ReturnType<typeof renderCharacterPage>;

/** What was sent to be saved for one character. */
function savesOf(id: string): Character[] {
  return repository.saveCharacter.mock.calls.map(([character]) => character as Character).filter((c) => c.id === id);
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

interface LateJob {
  /** What the job leaves behind on the server. */
  changes: Partial<Character>;
  request: keyof typeof repository;
  start: (rendered: RenderedPage) => void;
  title: string;
}

const lateJobs: LateJob[] = [
  {
    changes: { emotion_tags: "Sprite 1: calm\nSprite 2: tired\n" },
    request: "autoLabelCharacterSprites",
    start: ({ page }) => act(() => page.sprites.handleAutoLabel()),
    title: "automatic sprite tags",
  },
  {
    changes: { emotion_tags: "Sprite 1: calm\nSprite 2: tired\n" },
    request: "saveCharacterEmotionTags",
    start: ({ page }) => act(() => page.sprites.saveSpriteTags()),
    title: "saved sprite tags",
  },
  {
    changes: { emotion_tags: "Sprite 1: mika sad\n", sprites: [{ path: "data/sprite/mika/2.png" }] },
    request: "deleteCharacterSprite",
    start: (rendered) => {
      act(() => rendered.page.sprites.requestSelectedSpriteDelete());
      act(() => rendered.page.sprites.confirmPendingDelete());
    },
    title: "a deleted sprite",
  },
  {
    changes: { emotion_tags: "", sprites: [] },
    request: "deleteAllCharacterSprites",
    start: (rendered) => {
      act(() => rendered.page.sprites.requestClearSprites());
      act(() => rendered.page.sprites.confirmPendingDelete());
    },
    title: "a cleared sprite collection",
  },
  {
    changes: {
      default_sprite_group: "winter",
      sprite_groups: ["winter"],
      sprites: [
        { group: "winter", path: "data/sprite/mika/1.png" },
        { group: "winter", path: "data/sprite/mika/2.png" },
      ],
    },
    request: "saveCharacterSpriteGroups",
    start: ({ page }) => act(() => page.sprites.handleApplySpriteGroups({ defaultSpriteGroup: "winter" })),
    title: "saved outfit groups",
  },
  {
    changes: {
      sprites: [
        { path: "data/sprite/mika/1.png", portrait_crop: { x: 0.2, y: 0.3, zoom: 2 } },
        { path: "data/sprite/mika/2.png" },
      ],
    },
    request: "saveCharacter",
    start: ({ page }) => act(() => page.sprites.handleSavePortraitCrop(structuredClone(page.ctx.draft))),
    title: "a saved portrait crop",
  },
  {
    changes: {
      sprites: [
        { path: "data/sprite/mika/1.png", voice_path: "data/speech/mika/1.wav", voice_text: "Hello" },
        { path: "data/sprite/mika/2.png" },
      ],
    },
    request: "uploadSpriteVoice",
    start: (rendered) => {
      act(() => rendered.page.sprites.updatePendingVoicePath("D:/new/voice.wav"));
      act(() => rendered.page.sprites.uploadSelectedSpriteVoice());
    },
    title: "an uploaded sprite voice",
  },
  {
    changes: {
      sprites: [
        { path: "data/sprite/mika/1.png" },
        { path: "data/sprite/mika/2.png" },
        { path: "data/sprite/mika/3.png" },
      ],
    },
    request: "uploadCharacterSprites",
    start: ({ page }) => act(() => page.sprites.uploadSprites(["D:/new/3.png"])),
    title: "uploaded sprites",
  },
];

describe("replies that arrive after another character was opened", () => {
  it.each(lateJobs)("keeps $title with the character they belong to", async ({ changes, request, start }) => {
    const rendered = renderCharacterPage();
    await rendered.open("Mika");
    const reply = pendingReply<unknown>();
    repository[request].mockImplementationOnce(() => reply.promise);
    start(rendered);
    await waitFor(() => expect(repository[request]).toHaveBeenCalledOnce());
    const sentByJob = savesOf("id-mika").length;

    await rendered.open("Rin");
    rendered.type("Typed for Rin");
    const answer = server.change("Mika", changes);
    await act(async () =>
      reply.resolve(request === "autoLabelCharacterSprites" ? { tags: answer.emotion_tags } : answer),
    );

    await waitFor(() => expect(rendered.listed("Mika")).toMatchObject(changes));
    const rin = characterRow("Rin", { character_setting: "Typed for Rin" });
    expect(rendered.page.ctx.currentCharacterName).toBe("Rin");
    expect(rendered.page.ctx.draft).toEqual(rin);

    await waitForAutosave();
    const { emotion_tags, sprites } = rin;
    expect(server.row("Rin")).toMatchObject({ character_setting: "Typed for Rin", emotion_tags, sprites });
    expect(savesOf("id-rin").length).toBeGreaterThan(0);
    savesOf("id-rin").forEach((sent) => expect(sent).toMatchObject({ emotion_tags, sprites }));
    // Nothing sends the former state of the other character back either.
    expect(savesOf("id-mika")).toHaveLength(sentByJob);

    await rendered.open("Mika");
    expect(rendered.page.ctx.draft).toMatchObject(changes);
    expect(rendered.page.ctx.draft.character_setting).toBe("About Mika.");
  });

  it("opens the character with its own fields again, and saves nobody else's over them", async () => {
    const rendered = renderCharacterPage();
    await rendered.open("Mika");
    const reply = pendingReply<Character>();
    repository.saveCharacterSpriteGroups.mockImplementationOnce(() => reply.promise);
    act(() => rendered.page.sprites.handleApplySpriteGroups({ fallbackToDefaultGroup: false }));
    await waitFor(() => expect(repository.saveCharacterSpriteGroups).toHaveBeenCalledOnce());
    await rendered.open("Rin");
    await act(async () => reply.resolve(server.change("Mika", { fallback_to_default_group: false })));

    act(() => rendered.page.ctx.selectExistingCharacter("Mika"));
    await waitForAutosave();

    expect(rendered.page.ctx.draft).toEqual(server.row("Mika"));
    expect(server.row("Mika")).toEqual(characterRow("Mika", { fallback_to_default_group: false }));
    expect(repository.saveCharacter).not.toHaveBeenCalled();
  });

  it("opens a character as it is stored when a job for it still runs and nothing was typed", async () => {
    const rendered = renderCharacterPage();
    await rendered.open("Mika");
    const reply = pendingReply<Character>();
    repository.uploadCharacterSprites.mockImplementationOnce(() => reply.promise);
    act(() => rendered.page.sprites.uploadSprites(["D:/new/3.png"]));
    await rendered.open("Rin");
    await rendered.open("Mika");

    expect(rendered.page.ctx.draft).toEqual(server.row("Mika"));
    await act(async () => reply.resolve(server.row("Mika")));
  });

  it("keeps a portrait crop that was saved while an earlier request had no reply yet", async () => {
    const rendered = renderCharacterPage();
    await rendered.open("Mika");
    const reply = pendingReply<Character>();
    repository.saveCharacterSpriteGroups.mockReturnValueOnce(reply.promise);
    act(() => rendered.page.sprites.handleApplySpriteGroups({ defaultSpriteGroup: "home" }));
    await waitFor(() => expect(repository.saveCharacterSpriteGroups).toHaveBeenCalled());
    const early = server.change("Mika", { default_sprite_group: "home" });

    const portrait_crop = { x: 0.25, y: 0.25, zoom: 2 };
    act(() => rendered.page.sprites.handleOpenPortraitCrop());
    act(() => {
      const { ctx, sprites } = rendered.page;
      const [first, ...others] = structuredClone(ctx.draft.sprites);
      sprites.handleSavePortraitCrop({ ...ctx.draft, sprites: [{ ...first, portrait_crop }, ...others] });
    });
    await waitFor(() => expect(rendered.listed("Mika").sprites[0].portrait_crop).toEqual(portrait_crop));
    await act(async () => reply.resolve(early));
    expect(rendered.listed("Mika")).toMatchObject({ default_sprite_group: "home" });
    expect(rendered.listed("Mika").sprites[0].portrait_crop).toEqual(portrait_crop);
    expect(rendered.page.ctx.draft.sprites[0].portrait_crop).toEqual(portrait_crop);
  });

  it("saves what is typed in one character while a job still runs for another", async () => {
    const rendered = renderCharacterPage();
    await rendered.open("Mika");
    const reply = pendingReply<Character>();
    repository.uploadCharacterSprites.mockImplementationOnce(() => reply.promise);
    act(() => rendered.page.sprites.uploadSprites(["D:/new/3.png"]));
    await rendered.open("Rin");
    rendered.type("Typed for Rin");

    await waitForAutosave();

    expect(server.row("Rin").character_setting).toBe("Typed for Rin");
    await act(async () => reply.resolve(server.row("Mika")));
    expect(rendered.page.ctx.draft.character_setting).toBe("Typed for Rin");
  });
});
