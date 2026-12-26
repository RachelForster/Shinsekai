import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Background } from "../../../entities/config/types";
import type { BackgroundTranslateResult } from "../../../shared/platform/types";
import {
  chooseFromAddSheet,
  createButton,
  deferred,
  deleteOpenGroup,
  goBack,
  group,
  images,
  nameInput,
  openGroup,
  renderPage,
  trackTagInput,
  view,
} from "./backgroundPhonePage";

const repository = vi.hoisted(() => ({
  autoLabelBackgroundImages: vi.fn(),
  deleteAllBackgroundBgm: vi.fn(),
  deleteAllBackgroundImages: vi.fn(),
  deleteBackground: vi.fn(),
  deleteBackgroundBgm: vi.fn(),
  deleteBackgroundImage: vi.fn(),
  exportBackground: vi.fn(),
  importBackgrounds: vi.fn(),
  listBackgrounds: vi.fn(),
  listSlots: vi.fn(),
  saveBackground: vi.fn(),
  saveBackgroundBgmTags: vi.fn(),
  saveBackgroundImageTags: vi.fn(),
  translateBackgroundFields: vi.fn(),
  uploadBackgroundBgm: vi.fn(),
  uploadBackgroundImages: vi.fn(),
}));

vi.mock("../../../features/media-auto-label/useVisionAvailability", () => ({ useVisionAvailability: () => true }));
vi.mock("../../../features/knowledge-manager/KnowledgeManagerPage", () => ({ KnowledgeManagerPage: () => null }));

vi.mock("../../../shared/ui", async () => {
  const actual = await vi.importActual<typeof import("../../../shared/ui")>("../../../shared/ui");
  return {
    ...actual,
    PathPickerDialog: ({ onClose, onSelectMany, open }: ComponentProps<typeof actual.PathPickerDialog>) =>
      open ? (
        <button
          onClick={() => {
            onSelectMany?.(["D:/packs/picked"]);
            onClose();
          }}
          type="button"
        >
          Pick file
        </button>
      ) : null,
  };
});

vi.mock("../../../entities/files/repository", () => ({
  fileThumbnailBatch: async () => ({}),
  fileThumbnailUrl: (path: string) => `thumb://${path}`,
  fileUrl: (path: string) => `asset://${path}`,
  openExternal: vi.fn(),
}));

vi.mock("../../../entities/background/repository", () => ({
  ...repository,
  backgroundsQueryKey: ["backgrounds"],
  listBackgrounds: () => repository.listBackgrounds(),
}));

vi.mock("../../../entities/plugin/repository", async () => ({
  ...(await vi.importActual<object>("../../../entities/plugin/repository")),
  listPluginSlotContributions: () => repository.listSlots(),
}));

/** What the server holds: a refresh of the list gives this back. */
const stored = new Map<string, Background>();

function store(background: Background) {
  stored.set(background.name, background);
  return background;
}

const alphaTranslation: BackgroundTranslateResult = {
  bgTags: "Scene 1: harbour\n",
  bgmRowTags: ["calm"],
  bgmTags: "Music 1: calm",
  name: "Harbour",
};

const savesOf = (name: string) =>
  repository.saveBackground.mock.calls.map(([saved]) => saved as Background).filter((saved) => saved.name === name);
const folderInput = () => document.querySelector<HTMLInputElement>("#background-info-prefix-input")!;
const pick = () => fireEvent.click(screen.getByRole("button", { name: "Pick file" }));
const wait = (ms: number) => act(() => new Promise((done) => setTimeout(done, ms)));

async function startTranslation() {
  fireEvent.click(screen.getByRole("button", { name: "AI translate" }));
  await waitFor(() => expect(repository.translateBackgroundFields).toHaveBeenCalled());
}

async function saveBatchImageTags(value: string) {
  fireEvent.click(images().getByRole("button", { name: "Batch tags" }));
  const dialog = within(screen.getByRole("dialog", { name: "Batch image tags" }));
  fireEvent.change(dialog.getByRole("textbox"), { target: { value } });
  fireEvent.click(dialog.getByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(repository.saveBackground).toHaveBeenCalledTimes(1));
}

async function saveBatchTagsAgain() {
  repository.saveBackground.mockClear();
  await saveBatchImageTags("Scene 1: harbour");
}

describe("BackgroundManagerPage when work ends after another group was opened", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("matchMedia", (query: string) => ({
      addEventListener: () => undefined,
      matches: query === "(max-width: 760px)",
      removeEventListener: () => undefined,
    }));
    HTMLMediaElement.prototype.load = vi.fn();
    HTMLMediaElement.prototype.pause = vi.fn();
    stored.clear();
    ["Alpha", "Beta", "Gamma"].forEach((name) => store(group(name)));
    repository.listBackgrounds.mockImplementation(async () => [...stored.values()]);
    repository.saveBackground.mockImplementation(async (input: Background) => store(input));
    repository.saveBackgroundImageTags.mockImplementation(async ({ bgTags, name }: { bgTags: string; name: string }) =>
      store({ ...stored.get(name)!, bg_tags: bgTags }),
    );
    repository.saveBackgroundBgmTags.mockImplementation(async ({ bgmTags, name }: { bgmTags: string; name: string }) =>
      store({ ...stored.get(name)!, bgm_tags: bgmTags }),
    );
    repository.listSlots.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  describe("AI translation", () => {
    it("reaches the group it was made for, and leaves the one that is open alone", async () => {
      const translation = deferred<BackgroundTranslateResult>();
      repository.translateBackgroundFields.mockReturnValue(translation.promise);
      renderPage();
      await openGroup("Alpha");
      await startTranslation();
      await goBack();
      await openGroup("Beta");
      await act(async () => translation.resolve(alphaTranslation));
      await wait(800);

      expect(nameInput()).toHaveValue("Beta");
      expect(trackTagInput()).toHaveValue("");
      expect(repository.saveBackground).not.toHaveBeenCalled();
      expect(stored.get("Beta")).toEqual(group("Beta"));
      expect(repository.saveBackgroundImageTags.mock.calls).toEqual([
        [{ bgTags: "Scene 1: harbour\n", name: "Alpha" }],
      ]);
      expect(repository.saveBackgroundBgmTags).toHaveBeenCalledTimes(1);

      await goBack();
      await openGroup("Alpha");
      expect(nameInput()).toHaveValue("Alpha");
      expect(trackTagInput()).toHaveValue("calm");
    });

    it("keeps tags that were edited after it started", async () => {
      const translation = deferred<BackgroundTranslateResult>();
      repository.translateBackgroundFields.mockReturnValue(translation.promise);
      renderPage();
      await openGroup("Alpha");
      await startTranslation();
      fireEvent.change(trackTagInput(), { target: { value: "typed" } });
      await goBack();
      await openGroup("Beta");
      await waitFor(() => expect(savesOf("Alpha")).toHaveLength(1));
      await act(async () => translation.resolve(alphaTranslation));

      await waitFor(() => expect(stored.get("Alpha")!.bg_tags).toBe("Scene 1: harbour\n"));
      expect(repository.saveBackgroundBgmTags).not.toHaveBeenCalled();
      await goBack();
      await openGroup("Alpha");
      expect(trackTagInput()).toHaveValue("typed");
    });

    it("keeps a tag whose save is still running when it ends, and comes after it", async () => {
      const save = deferred<Background>();
      const translation = deferred<BackgroundTranslateResult>();
      repository.saveBackground.mockReturnValueOnce(save.promise);
      repository.translateBackgroundFields.mockReturnValue(translation.promise);
      renderPage();
      await openGroup("Alpha");
      await startTranslation();
      fireEvent.change(trackTagInput(), { target: { value: "typed" } });
      await goBack();
      await openGroup("Beta");
      await waitFor(() => expect(repository.saveBackground).toHaveBeenCalledTimes(1));
      await act(async () => translation.resolve(alphaTranslation));
      await act(async () => save.resolve(store(savesOf("Alpha")[0])));
      await waitFor(() => expect(repository.saveBackgroundImageTags).toHaveBeenCalledTimes(1));
      expect(repository.saveBackgroundBgmTags).not.toHaveBeenCalled();
      expect(stored.get("Alpha")!.bg_tags).toContain("harbour");
      expect(stored.get("Alpha")!.bgm_tags).toContain("typed");
    });

    it("fills in the group it was started in when that is open again", async () => {
      const translation = deferred<BackgroundTranslateResult>();
      repository.translateBackgroundFields.mockReturnValue(translation.promise);
      renderPage();
      await openGroup("Alpha");
      await startTranslation();
      await goBack();
      await openGroup("Beta");
      await goBack();
      await openGroup("Alpha");
      await act(async () => translation.resolve(alphaTranslation));

      expect(nameInput()).toHaveValue("Harbour");
      expect(trackTagInput()).toHaveValue("calm");
    });

    it("does not fill in the next new group when the first one was left", async () => {
      const translation = deferred<BackgroundTranslateResult>();
      repository.translateBackgroundFields.mockReturnValue(translation.promise);
      renderPage();
      await within(view()).findByRole("button", { name: /^Alpha/ });
      chooseFromAddSheet("New background group");
      fireEvent.change(nameInput(), { target: { value: "First" } });
      await startTranslation();
      await goBack();
      chooseFromAddSheet("New background group");
      fireEvent.change(nameInput(), { target: { value: "Second" } });
      await act(async () => translation.resolve({ bgTags: "", bgmTags: "", name: "Premier" }));

      expect(nameInput()).toHaveValue("Second");
    });
  });

  describe("an action tapped while the group is being saved", () => {
    async function tapInAlphaThenOpenBeta(tap: () => void) {
      const save = deferred<Background>();
      repository.saveBackground.mockReturnValueOnce(save.promise);
      renderPage();
      await openGroup("Alpha");
      fireEvent.change(trackTagInput(), { target: { value: "calm" } });
      await waitFor(() => expect(repository.saveBackground).toHaveBeenCalled(), { timeout: 2000 });
      tap();
      await goBack();
      await openGroup("Beta");
      await act(async () => save.resolve(store({ ...group("Alpha"), bgm_tags: "Music 1: calm" })));
    }

    it("uploads pictures into the group they were chosen for", async () => {
      repository.uploadBackgroundImages.mockReturnValue(new Promise(() => undefined));
      await tapInAlphaThenOpenBeta(() => {
        fireEvent.click(images().getByText(/^Upload/));
        pick();
      });
      await waitFor(() => expect(repository.uploadBackgroundImages).toHaveBeenCalled());
      expect(repository.uploadBackgroundImages.mock.calls).toEqual([
        [{ bgTags: "Scene 1: Alpha\n", name: "Alpha", paths: ["D:/packs/picked"] }],
      ]);
    });

    it("uploads music into the group it was chosen for", async () => {
      repository.uploadBackgroundBgm.mockReturnValue(new Promise(() => undefined));
      await tapInAlphaThenOpenBeta(() => {
        fireEvent.click(screen.getByRole("button", { name: "Upload music" }));
        pick();
      });
      await waitFor(() => expect(repository.uploadBackgroundBgm).toHaveBeenCalled());
      expect(repository.uploadBackgroundBgm.mock.calls).toEqual([
        [{ bgmTags: expect.stringContaining("calm"), name: "Alpha", paths: ["D:/packs/picked"] }],
      ]);
    });

    it("saves picture descriptions of the group they were typed in", async () => {
      await tapInAlphaThenOpenBeta(() =>
        fireEvent.click(images().getByRole("button", { hidden: true, name: "Save description" })),
      );
      await waitFor(() => expect(repository.saveBackgroundImageTags).toHaveBeenCalled());
      expect(repository.saveBackgroundImageTags.mock.calls).toEqual([[{ bgTags: "Scene 1: Alpha\n", name: "Alpha" }]]);
    });
  });

  describe("saves an edit in one group", () => {
    /** Edits Alpha while the other work runs, moves on to Gamma, lets the work end and comes back. */
    async function editAlphaThenOpenGamma(endWork: () => void) {
      await openGroup("Alpha");
      fireEvent.change(trackTagInput(), { target: { value: "calm" } });
      await goBack();
      await openGroup("Gamma");
      await act(async () => endWork());
      await waitFor(() => expect(stored.get("Alpha")!.bgm_tags).toContain("calm"));
      await goBack();
      await openGroup("Alpha");
      expect(trackTagInput()).toHaveValue("calm");
    }

    it("while a new group is being created", async () => {
      const create = deferred<Background>();
      repository.saveBackground.mockReturnValueOnce(create.promise);
      renderPage();
      await within(view()).findByRole("button", { name: /^Alpha/ });
      chooseFromAddSheet("New background group");
      fireEvent.change(nameInput(), { target: { value: "Late" } });
      fireEvent.click(createButton());
      await waitFor(() => expect(repository.saveBackground).toHaveBeenCalledTimes(1));
      await goBack();
      await editAlphaThenOpenGamma(() => create.resolve(store(group("Late"))));
    });

    it("while another group is being deleted", async () => {
      const remove = deferred<void>();
      repository.deleteBackground.mockReturnValue(remove.promise);
      renderPage();
      await openGroup("Beta");
      await deleteOpenGroup();
      await editAlphaThenOpenGamma(() => {
        stored.delete("Beta");
        remove.resolve();
      });
    });

    it("while the batch tags of another group are being saved", async () => {
      const save = deferred<Background>();
      repository.saveBackground.mockReturnValueOnce(save.promise);
      renderPage();
      await openGroup("Beta");
      await saveBatchImageTags("Scene 1: harbour");
      await goBack();
      await editAlphaThenOpenGamma(() => save.resolve(store({ ...group("Beta"), bg_tags: "Scene 1: harbour" })));
    });

    it("while an upload runs in another group", async () => {
      const upload = deferred<Background>();
      repository.uploadBackgroundImages.mockReturnValue(upload.promise);
      renderPage();
      await openGroup("Beta");
      fireEvent.click(images().getByText(/^Upload/));
      pick();
      await waitFor(() => expect(repository.uploadBackgroundImages).toHaveBeenCalled());
      await goBack();
      await editAlphaThenOpenGamma(() => upload.resolve(group("Beta")));
    });
  });

  it("keeps what is typed in the group whose batch tags are being saved, and saves it afterwards", async () => {
    const save = deferred<Background>();
    repository.saveBackground.mockReturnValueOnce(save.promise);
    renderPage();
    await openGroup("Alpha");
    await saveBatchImageTags("Scene 1: harbour");
    fireEvent.change(trackTagInput(), { target: { value: "typed" } });
    await wait(800);
    expect(repository.saveBackground).toHaveBeenCalledTimes(1);

    await act(async () => save.resolve(store({ ...group("Alpha"), bg_tags: "Scene 1: harbour" })));
    expect(trackTagInput()).toHaveValue("typed");
    await waitFor(() => expect(repository.saveBackground).toHaveBeenCalledTimes(2), { timeout: 2000 });
    expect(stored.get("Alpha")).toMatchObject({
      bg_tags: "Scene 1: harbour",
      bgm_tags: expect.stringContaining("typed"),
    });
  });

  describe("a group that was left and opened again", () => {
    async function leaveAndReopenAlpha() {
      await goBack();
      await openGroup("Beta");
      await goBack();
      await openGroup("Alpha");
    }

    it("keeps batch tags whose save had not ended", async () => {
      const save = deferred<Background>();
      repository.saveBackground.mockReturnValueOnce(save.promise);
      renderPage();
      await openGroup("Alpha");
      await saveBatchImageTags("Scene 1: harbour");
      await leaveAndReopenAlpha();
      await act(async () => save.resolve(store(savesOf("Alpha")[0])));
      await wait(800);

      expect(stored.get("Alpha")!.bg_tags).toContain("harbour");
      expect(repository.saveBackground).toHaveBeenCalledTimes(1);
    });

    it("shows a tag whose save had not ended, and keeps it with the next edit", async () => {
      const save = deferred<Background>();
      repository.saveBackground.mockReturnValueOnce(save.promise);
      renderPage();
      await openGroup("Alpha");
      fireEvent.change(trackTagInput(), { target: { value: "typed" } });
      await leaveAndReopenAlpha();
      expect(trackTagInput()).toHaveValue("typed");
      await act(async () => save.resolve(store(savesOf("Alpha")[0])));
      await saveBatchTagsAgain();
      await waitFor(() => expect(stored.get("Alpha")!.bg_tags).toContain("harbour"), { timeout: 2000 });
      expect(stored.get("Alpha")!.bgm_tags).toContain("typed");
    });

    it("still has a tag that could not be saved, and tries again", async () => {
      repository.saveBackground.mockRejectedValueOnce(new Error("offline"));
      renderPage();
      await openGroup("Alpha");
      fireEvent.change(trackTagInput(), { target: { value: "typed" } });
      await leaveAndReopenAlpha();

      expect(trackTagInput()).toHaveValue("typed");
      await waitFor(() => expect(stored.get("Alpha")!.bgm_tags).toContain("typed"), { timeout: 2000 });
    });
  });

  it("saves a tag that was typed while the group's own upload ran, with the uploaded pictures", async () => {
    const upload = deferred<Background>();
    const uploaded = { ...group("Alpha"), sprites: [...group("Alpha").sprites, { path: "D:/packs/picked.png" }] };
    repository.uploadBackgroundImages.mockReturnValue(upload.promise);
    renderPage();
    await openGroup("Alpha");
    fireEvent.click(images().getByText(/^Upload/));
    pick();
    await waitFor(() => expect(repository.uploadBackgroundImages).toHaveBeenCalled());
    fireEvent.change(trackTagInput(), { target: { value: "typed" } });
    await goBack();
    await openGroup("Beta");
    expect(repository.saveBackground).not.toHaveBeenCalled();
    await act(async () => upload.resolve(store(uploaded)));

    await waitFor(() => expect(stored.get("Alpha")!.bgm_tags).toContain("typed"));
    expect(stored.get("Alpha")!.sprites).toEqual(uploaded.sprites);
    expect(repository.saveBackground).toHaveBeenCalledTimes(1);
    expect(trackTagInput()).toHaveValue("");
  });

  it("stays on the list when the first group was left before it was saved", async () => {
    const create = deferred<Background>();
    stored.clear();
    repository.saveBackground.mockReturnValueOnce(create.promise);
    renderPage();
    await within(view()).findByRole("button", { name: "Add backgrounds" });
    chooseFromAddSheet("New background group");
    fireEvent.change(nameInput(), { target: { value: "First" } });
    fireEvent.click(createButton());
    await waitFor(() => expect(repository.saveBackground).toHaveBeenCalled());
    await goBack();
    await act(async () => create.resolve(store(group("First"))));

    expect(view()).toHaveAttribute("data-view", "list");
    await openGroup("First");
    fireEvent.change(trackTagInput(), { target: { value: "calm" } });
    await waitFor(() => expect(stored.get("First")!.bgm_tags).toContain("calm"), { timeout: 2000 });
  });

  it("suggests a free folder for a second new group once the first one is saved", async () => {
    const create = deferred<Background>();
    repository.saveBackground.mockReturnValueOnce(create.promise);
    renderPage();
    await within(view()).findByRole("button", { name: /^Alpha/ });
    chooseFromAddSheet("New background group");
    fireEvent.change(nameInput(), { target: { value: "\u6d77\u8fb9" } });
    const firstFolder = folderInput().value;
    fireEvent.click(createButton());
    await waitFor(() => expect(repository.saveBackground).toHaveBeenCalledTimes(1));
    await goBack();
    chooseFromAddSheet("New background group");
    fireEvent.change(nameInput(), { target: { value: "\u5c71\u8c37" } });
    await act(async () =>
      create.resolve(store({ ...group("\u6d77\u8fb9"), id: "id-first", sprite_prefix: firstFolder })),
    );

    await waitFor(() => expect(folderInput().value).not.toBe(firstFolder));
    fireEvent.click(createButton());
    await waitFor(() => expect(repository.saveBackground).toHaveBeenCalledTimes(2));
    expect(savesOf("\u5c71\u8c37")[0].sprite_prefix).toBe(folderInput().value);
  });

  it("keeps a folder that was typed by hand when the list changes", async () => {
    const client = renderPage();
    await within(view()).findByRole("button", { name: /^Alpha/ });
    chooseFromAddSheet("New background group");
    fireEvent.change(folderInput(), { target: { value: "harbour" } });
    fireEvent.change(nameInput(), { target: { value: "Port" } });
    store(group("Delta"));
    await act(() => client.invalidateQueries({ queryKey: ["backgrounds"] }));
    await waitFor(() =>
      expect(document.querySelector('.background-page__group-select option[value="Delta"]')).not.toBeNull(),
    );

    expect(folderInput()).toHaveValue("harbour");
  });
});
