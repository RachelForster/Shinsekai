import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Character } from "../../../entities/config/types";
import type { CharacterPageContext } from "../../../features/character-editor/characterContext";
import { useCharacterPageController } from "../../../features/character-editor/controllers/useCharacterPageController";
import { CharacterModelStatePanel } from "../../../features/character-editor/sections/CharacterModelStatePanel";
import l2dFormat from "../../../modules/character-visual/adapters/l2d/format";
import { clearRegisteredAvatarFormats, registerAvatarFormat } from "../../../modules/character-visual/registry";
import { I18nProvider } from "../../../shared/i18n";
import { sampleConfig } from "../../../shared/platform/sampleData";
import type { ShinsekaiPlatform } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";
import { waitForAutosave } from "./characterPageHarness";
import { characterRow, createCharacterServer, pendingReply, type CharacterServer } from "./characterPageServer";

const pickPath = vi.hoisted(() => vi.fn());
vi.mock("../../../shared/desktop/desktopApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../shared/desktop/desktopApi")>()),
  isTauriDesktop: () => true,
  pickDesktopNativePath: pickPath,
}));

const repository = vi.hoisted(() => ({
  bootstrapCharacterModelStates: vi.fn(),
  deleteCharacterModelStates: vi.fn(),
  importCharacterModel: vi.fn(),
  importCharacterModelStates: vi.fn(),
  listCharacters: vi.fn(),
  saveCharacter: vi.fn(),
  saveCharacterModelState: vi.fn(),
}));

vi.mock("../../../entities/character/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/character/repository")>()),
  ...repository,
}));

vi.mock("../../../entities/config/repository", () => ({
  configQueryKey: ["config"],
  getAppConfig: async () => structuredClone(sampleConfig),
}));

const neutral = { expressions: [], motion: "", parameters: {} };
const session = {
  apply: vi.fn(async () => {}),
  capabilities: l2dFormat.capabilities,
  controls: {},
  dispose: vi.fn(),
  readState: () => neutral,
  resize: vi.fn(),
  setMouthOpen: vi.fn(),
};

/** What the server holds of a Live2D model with these presets. */
const live2d = (model: string, ...presets: string[]): Partial<Character> => ({
  avatar_type: "l2d",
  avatars: {
    l2d: {
      emotion_tags: presets.map((name, index) => `Sprite ${index + 1}: ${name}\n`).join(""),
      model_path: `/models/${model}.model3.json`,
      sprites: presets.map((name) => ({ path: `/models/${name}.json` })),
    },
  },
});

let server: CharacterServer;
let page: CharacterPageContext;

function Page({ editorShown }: { editorShown: boolean }) {
  page = useCharacterPageController();
  return editorShown ? <CharacterModelStatePanel ctx={page} id="character-model-state" /> : null;
}

async function renderPage(
  client = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } }),
) {
  const tree = (editorShown: boolean) => (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <I18nProvider language="en">
          <Page editorShown={editorShown} />
        </I18nProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
  const { rerender, unmount } = render(tree(true));
  await waitFor(() => expect(page.draft.name).toBe("Mika"));
  return {
    listed: () => client.getQueryData<Character[]>(["characters"])?.find((item) => item.id === "id-mika"),
    openAnother: async () => {
      act(() => page.selectExistingCharacter("Rin"));
      await waitFor(() => expect(page.draft.name).toBe("Rin"));
    },
    /** The phone shows its list of characters; the page itself stays. */
    showList: async () => rerender(tree(false)),
    leave: async () => unmount(),
    openAgain: async () => {
      unmount();
      return renderPage(client);
    },
  };
}

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const type = (text: string) => act(() => page.updateField("character_setting", text));

interface ModelJob {
  changes: Partial<Character>;
  request: keyof typeof repository;
  start: () => Promise<void> | void;
  title: string;
}

const importModel: ModelJob = {
  changes: live2d("new"),
  request: "importCharacterModel",
  async start() {
    // The editor clears its fields once more when it has taken over the character.
    await waitFor(() => {
      const entry = screen.getByRole("textbox", { name: "Model entry" });
      fireEvent.change(entry, { target: { value: "D:/new.model3.json" } });
      expect(screen.getByRole("button", { name: "Import model" })).toBeEnabled();
    });
    press("Import model");
  },
  title: "an imported model",
};

const jobs: ModelJob[] = [
  importModel,
  {
    changes: live2d("mika", "old", "happy"),
    request: "bootstrapCharacterModelStates",
    async start() {
      await waitFor(() => expect(screen.getByRole("button", { name: "Generate starter presets" })).toBeEnabled());
      press("Generate starter presets");
    },
    title: "generated starter presets",
  },
  {
    changes: live2d("mika", "old", "wave"),
    request: "importCharacterModelStates",
    async start() {
      press("Pose / motion files (multiple selection)");
      await waitFor(() => expect(screen.getByRole("button", { name: "Import presets in batch" })).toBeEnabled());
      press("Import presets in batch");
    },
    title: "imported presets",
  },
  {
    changes: live2d("mika"),
    request: "deleteCharacterModelStates",
    start() {
      press("Delete this preset");
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
    },
    title: "a deleted preset",
  },
  {
    changes: live2d("mika", "old", "smile"),
    request: "saveCharacterModelState",
    async start() {
      press("New state");
      await waitFor(() => expect(screen.getByRole("button", { name: "Save state" })).toBeEnabled());
      press("Save state");
    },
    title: "a new state",
  },
];

/** Starts a job whose request the server answers when the test says so. */
async function startJob({ changes, request, start }: ModelJob) {
  const gate = pendingReply<void>();
  repository[request].mockImplementationOnce(async () => {
    await gate.promise;
    return server.change("Mika", changes);
  });
  await start();
  await waitFor(() => expect(repository[request]).toHaveBeenCalledOnce());
  return () => act(async () => gate.resolve());
}

beforeEach(() => {
  localStorage.setItem("shinsekai.character-editor.last", JSON.stringify({ id: "id-mika", name: "Mika" }));
  vi.resetAllMocks();
  server = createCharacterServer(characterRow("Mika", live2d("mika", "old")), characterRow("Rin"));
  repository.listCharacters.mockImplementation(async () => server.list());
  repository.saveCharacter.mockImplementation(async (character: Character, originalName?: string) =>
    server.save(character, originalName),
  );
  pickPath.mockResolvedValue(["C:/motions/wave.pose"]);
  registerAvatarFormat({
    ...l2dFormat,
    load: async () => ({ Editor: () => null, create: async () => session }),
    stateExtensions: [".pose"],
  });
  window.__SHINSEKAI_IPC__ = {
    characters: {},
    files: { modelUrl: (_model: string, path: string) => `http://localhost/api/avatar/file?path=${path}` },
  } as unknown as ShinsekaiPlatform;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ json: async () => neutral, ok: true })),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
    },
  );
});

afterEach(() => {
  cleanup();
  clearRegisteredAvatarFormats();
  delete window.__SHINSEKAI_IPC__;
  vi.unstubAllGlobals();
});

describe("a change of the model that ends when its editor is gone", () => {
  it.each(jobs)("stays with the character, together with typed text: $title", async (job) => {
    const { listed, openAnother } = await renderPage();
    const finish = await startJob(job);
    type("Typed during the job.");
    await openAnother();
    await finish();
    await waitForAutosave();
    expect(listed()).toMatchObject({ ...job.changes, character_setting: "Typed during the job." });

    act(() => page.selectExistingCharacter("Mika"));
    await waitFor(() => expect(page.draft.name).toBe("Mika"));
    type("Typed after the job.");
    await waitForAutosave();
    expect(server.row("Mika")).toMatchObject({ ...job.changes, character_setting: "Typed after the job." });
  });

  it.each([
    ["the page was left", "leave"],
    ["the phone went back to its list", "showList"],
  ] as const)("stays with the character when %s", async (_case, go) => {
    const rendered = await renderPage();
    const finish = await startJob(importModel);
    type("Typed during the job.");
    await rendered[go]();
    await finish();
    await waitForAutosave();
    const expected = { ...importModel.changes, character_setting: "Typed during the job." };
    expect(server.row("Mika")).toMatchObject(expected);
    expect(rendered.listed()).toMatchObject(expected);
  });

  it("stays with the character when it has another name by then", async () => {
    const { listed, openAnother } = await renderPage();
    const finish = await startJob(importModel);
    const early = server.change("Mika", importModel.changes);
    repository.listCharacters.mockImplementation(() => new Promise(() => {}));
    act(() => page.replaceCharacterInCache({ ...early, avatars: live2d("mika", "old").avatars!, name: "Sora" }));
    await waitFor(() => expect(listed()?.name).toBe("Sora"));
    await openAnother();
    await finish();
    expect(listed()).toMatchObject({ ...importModel.changes, name: "Sora" });
  });
});

describe("a change of the model while typed text is on its way", () => {
  it.each([
    ...jobs.map((job) => ({ ...job, reopened: false })),
    { ...importModel, reopened: true, title: "an imported model, after the page was opened again" },
  ])("waits for that save, which still has the former model: $title", async (job) => {
    const rendered = await renderPage();
    const save = pendingReply<void>();
    repository.saveCharacter.mockImplementationOnce(async (character: Character) => {
      await save.promise;
      return server.save(character);
    });
    type("Typed before the job.");
    await waitForAutosave();
    expect(repository.saveCharacter).toHaveBeenCalledOnce();
    if (job.reopened) {
      await rendered.openAgain();
    }
    repository[job.request].mockImplementationOnce(async () => server.change("Mika", job.changes));
    await job.start();
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
    expect(repository[job.request]).not.toHaveBeenCalled();

    await act(async () => save.resolve());
    await waitFor(() => expect(repository[job.request]).toHaveBeenCalledOnce());
    await waitForAutosave();
    expect(server.row("Mika")).toMatchObject({ ...job.changes, character_setting: "Typed before the job." });
  });
});
