import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { numberedTags } from "../../../shared/assets/assetText";
import { openEffects, settle, waitForAutosave } from "./effectControllers";
import { effectRows, effectScheme, startEffectServer } from "./effectServer";

const repository = vi.hoisted(() => ({
  deleteEffect: vi.fn(),
  deleteEffectAmbient: vi.fn(),
  deleteEffectAudio: vi.fn(),
  deleteEffectImage: vi.fn(),
  importEffects: vi.fn(),
  listEffects: vi.fn(),
  saveEffect: vi.fn(),
  saveEffectAudioTags: vi.fn(),
  saveEffectImageTags: vi.fn(),
  uploadEffectAmbient: vi.fn(),
  uploadEffectAudio: vi.fn(),
  uploadEffectImages: vi.fn(),
}));

vi.mock("../../../entities/effect/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/effect/repository")>()),
  ...repository,
}));

type OpenPage = Awaited<ReturnType<typeof openEffects>>["result"];

let server: ReturnType<typeof startEffectServer>;

beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
  server = startEffectServer(repository, [
    effectScheme("Rain", ["cloud", "puddle"], ["drops", "thunder"], ["fog", "mist"]),
    effectScheme("Snow", ["flake"], ["wind"]),
  ]);
});

afterEach(cleanup);

describe("a prompt that is put back while a request with other text is running", () => {
  it.each(["a rename", "a save of the picture prompts"])("ends up saved after %s", async (request) => {
    const isRename = request === "a rename";
    const running = isRename ? server.hold.save() : server.hold.saveImageTags();
    const { open, result } = await openEffects("Rain");
    act(() => result.current.images.updateImageRowTag(0, "mistake"));
    if (isRename) act(() => result.current.page.updateField("name", "Storm"));
    act(() => (isRename ? result.current.page.confirmIdentityName() : result.current.images.saveImageTags()));
    await settle();
    act(() => result.current.images.updateImageRowTag(0, "cloud"));
    await open("Snow");
    await act(async () => running.answer());
    await waitForAutosave();
    expect(effectRows(server.find(isRename ? "Storm" : "Rain"), "image")).toEqual(["cloud", "puddle"]);
  });

  it("is not undone by an upload that was sent before it was typed and is handled after its save", async () => {
    const upload = server.hold.uploadAudio();
    const { open, result } = await openEffects("Rain");
    act(() => result.current.audio.uploadAudio(["D:/new.wav"]));
    await waitFor(() => expect(repository.uploadEffectAudio).toHaveBeenCalled());
    act(() => result.current.audio.updateAudioRowTag(0, "typed"));
    act(() => result.current.audio.saveAudioTags());
    await settle();
    await open("Snow");
    await act(async () => upload.answer());
    await waitForAutosave();
    expect(effectRows(server.find("Rain"), "audio")).toEqual(["typed", "thunder", ""]);
  });
});

it("keeps a prompt that is put back while an upload with other text is running", async () => {
  const upload = server.hold.uploadAudio();
  const { result } = await openEffects("Rain");
  act(() => result.current.audio.updateAudioRowTag(0, "mistake"));
  act(() => result.current.audio.uploadAudio(["D:/new.wav"]));
  await settle();
  act(() => result.current.audio.updateAudioRowTag(0, "drops"));
  await act(async () => upload.answer());
  await waitForAutosave();
  expect(effectRows(server.find("Rain"), "audio")).toEqual(["drops", "thunder", ""]);
});

describe("prompts that were saved elsewhere", () => {
  const deletes = {
    ambient: (page: OpenPage) => act(() => page.current.ambient.deleteAmbient(0)),
    audio: (page: OpenPage) => {
      act(() => page.current.audio.toggleAudioSelection(0, true));
      act(() => page.current.audio.requestDeleteSelectedAudio());
      act(() => page.current.audio.confirmPendingAudioDelete());
    },
    image: (page: OpenPage) => act(() => page.current.images.deleteImage(0)),
  };

  it.each(Object.keys(deletes) as (keyof typeof deletes)[])(
    "stay when one of the %s files is deleted in a scheme where nothing was typed",
    async (kind) => {
      const { result } = await openEffects("Rain");
      server.change("Rain", {
        ambient_tags: numberedTags("环境", ["FOG", "MIST"]),
        audio_tags: numberedTags("特效", ["DROPS", "THUNDER"]),
        image_tags: numberedTags("图片", ["CLOUD", "LAKE"]),
      });
      deletes[kind](result);
      await waitForAutosave();
      const expected = { ambient: "MIST", audio: "THUNDER", image: "LAKE" }[kind];
      expect(effectRows(result.current.page.draft, kind)).toEqual([expected]);
      expect(effectRows(server.find("Rain"), kind)).toEqual([expected]);
    },
  );
});

describe("files that are added while another one is still being deleted, before the scheme is left", () => {
  it.each(["ambient", "audio", "image"] as const)("leave the prompts with their %s files", async (kind) => {
    const { open, result } = await openEffects("Rain");
    const sections = {
      ambient: {
        added: server.hold.uploadAmbient(),
        kept: "mist",
        removal: server.hold.deleteAmbient(),
        remove: () => result.current.ambient.deleteAmbient(0),
        upload: () => result.current.ambient.uploadAmbient(["D:/new"]),
      },
      audio: {
        added: server.hold.uploadAudio(),
        kept: "thunder",
        removal: server.hold.deleteAudio(),
        remove: () => result.current.audio.confirmPendingAudioDelete(),
        upload: () => result.current.audio.uploadAudio(["D:/new"]),
      },
      image: {
        added: server.hold.uploadImages(),
        kept: "puddle",
        removal: server.hold.deleteImage(),
        remove: () => result.current.images.deleteImage(0),
        upload: () => result.current.images.uploadImages(["D:/new"]),
      },
    };
    const { added, kept, removal, remove, upload } = sections[kind];
    act(() => result.current.audio.toggleAudioSelection(0, true));
    if (kind === "audio") act(() => result.current.audio.requestDeleteSelectedAudio());
    act(remove);
    await settle();
    await act(async () => removal.handle());
    act(upload);
    await settle();
    await open("Snow");
    await act(async () => removal.answer());
    await act(async () => added.answer());
    await waitForAutosave();
    await open("Rain");
    expect(effectRows(result.current.page.draft, kind)).toEqual([kept, ""]);
    expect(effectRows(server.find("Rain"), kind)).toEqual([kept, ""]);
  });
});

it("does not bring the old text of a closed scheme back with a list that was asked for before its save", async () => {
  const upload = server.hold.uploadAudio();
  const { open, result } = await openEffects("Rain");
  act(() => result.current.audio.uploadAudio(["D:/new.wav"]));
  await waitFor(() => expect(repository.uploadEffectAudio).toHaveBeenCalled());
  act(() => result.current.images.updateImageRowTag(0, "typed"));
  await open("Snow");
  const list = server.hold.list();
  const save = server.hold.save();
  await act(async () => upload.answer());
  await waitFor(() => expect(repository.saveEffect).toHaveBeenCalledTimes(1));
  await act(async () => list.handle());
  await act(async () => save.answer());
  await settle();
  await act(async () => list.answer());
  await settle();

  await open("Rain");
  expect(result.current.images.imageRowTags).toEqual(["typed", "puddle"]);
  act(() => result.current.images.updateImageRowTag(1, "next"));
  await waitForAutosave();
  expect(effectRows(server.find("Rain"), "image")).toEqual(["typed", "next"]);
});

it("does not bring a deleted scheme back by the late answer of its own upload", async () => {
  const removal = server.hold.delete();
  const upload = server.hold.uploadAudio();
  const { open, result } = await openEffects("Rain");
  act(() => result.current.audio.uploadAudio(["D:/new.wav"]));
  await settle();
  act(() => result.current.audio.updateAudioRowTag(0, "typed"));
  await act(async () => upload.handle());
  act(() => result.current.page.requestDeleteEffect());
  act(() => result.current.page.confirmDeleteEffect());
  await open("Snow");
  await act(async () => removal.handle());
  const lists = [server.hold.list(), server.hold.list()];
  await act(async () => {
    removal.answer();
    upload.answer();
  });
  await waitForAutosave();
  await act(async () => lists.forEach((list) => list.answer()));
  expect(server.names()).toEqual(["Snow"]);
  expect(result.current.page.data.map((item) => item.name)).toEqual(["Snow"]);
});

describe("a rename", () => {
  it("leaves the prompts with their files when it is answered before a delete that was handled first", async () => {
    const removal = server.hold.deleteImage();
    const { result } = await openEffects("Rain");
    act(() => result.current.images.updateImageRowTag(1, "typed"));
    act(() => result.current.images.deleteImage(0));
    await settle();
    await act(async () => removal.handle());
    act(() => result.current.page.updateField("name", "Storm"));
    act(() => result.current.page.confirmIdentityName());
    await waitFor(() => expect(result.current.page.currentEffectName).toBe("Storm"));
    await act(async () => removal.answer());
    await waitForAutosave();
    expect(result.current.images.imageRowTags).toEqual(["typed"]);
    expect(effectRows(server.find("Storm"), "image")).toEqual(["typed"]);
  });

  it.each(["the rename", "the save before it"])(
    "does not bring a deleted scheme back while %s runs",
    async (running) => {
      const call = server.hold.save();
      const { result } = await openEffects("Rain");
      if (running === "the save before it") {
        act(() => result.current.images.updateImageRowTag(0, "typed"));
        await waitForAutosave();
      }
      act(() => result.current.page.updateField("name", "Storm"));
      act(() => result.current.page.confirmIdentityName());
      await waitFor(() => expect(repository.saveEffect).toHaveBeenCalledTimes(1));
      act(() => result.current.page.requestDeleteEffect());
      act(() => result.current.page.confirmDeleteEffect());
      await settle();
      await act(async () => call.answer());
      await waitForAutosave();
      expect(server.names()).toEqual(["Snow"]);
      expect(result.current.page.data.map((item) => item.name)).toEqual(["Snow"]);
    },
  );

  it("is not undone by the late answer of a save of prompts", async () => {
    const savePrompts = server.hold.saveImageTags();
    const { result } = await openEffects("Rain");
    act(() => result.current.images.saveImageTags());
    await waitFor(() => expect(repository.saveEffectImageTags).toHaveBeenCalled());
    await act(async () => savePrompts.handle());
    act(() => result.current.page.updateField("name", "Storm"));
    act(() => result.current.page.confirmIdentityName());
    await waitFor(() => expect(result.current.page.currentEffectName).toBe("Storm"));
    const list = server.hold.list();
    await act(async () => savePrompts.answer());
    act(() => result.current.images.updateImageRowTag(0, "typed"));
    await waitForAutosave();
    await act(async () => list.answer());
    await settle();
    expect(server.names()).toEqual(["Storm", "Snow"]);
    expect(result.current.page.currentEffectName).toBe("Storm");
    expect(effectRows(server.find("Storm"), "image")).toEqual(["typed", "puddle"]);
  });

  it("keeps its scheme open when the list brings the new name first", async () => {
    const rename = server.hold.save();
    const { client, result } = await openEffects("Rain");
    act(() => result.current.page.updateField("name", "Storm"));
    act(() => result.current.page.confirmIdentityName());
    await waitFor(() => expect(repository.saveEffect).toHaveBeenCalled());
    act(() => result.current.images.updateImageRowTag(0, "typed"));
    await act(async () => rename.handle());
    await act(() => client.invalidateQueries({ queryKey: ["effects"] }));
    await settle();
    expect(result.current.images.imageRowTags).toEqual(["typed", "puddle"]);
    await act(async () => rename.answer());
    act(() => result.current.images.updateImageRowTag(1, "later"));
    await waitForAutosave();
    expect(result.current.page.currentEffectName).toBe("Storm");
    expect(effectRows(server.find("Storm"), "image")).toEqual(["typed", "later"]);
  });
});

describe("a new form", () => {
  it("stays open with its text when an import ends", async () => {
    const pack = server.hold.import();
    const { result } = await openEffects("Rain");
    act(() => result.current.page.importEffects(["Fog"]));
    act(() => result.current.page.startCreatingEffect());
    act(() => result.current.page.updateField("name", "typed"));
    await act(async () => pack.answer());
    await waitFor(() => expect(result.current.page.data.map((item) => item.name)).toContain("Fog"));
    expect(result.current.page.isCreating).toBe(true);
    expect(result.current.page.draft.name).toBe("typed");
  });

  it("does not take the page away from another scheme when it is saved", async () => {
    const create = server.hold.save();
    const { open, result } = await openEffects("Rain");
    act(() => result.current.page.startCreatingEffect());
    act(() => result.current.page.updateField("name", "Fog"));
    act(() => result.current.page.saveDraft());
    await settle();
    await open("Rain");
    act(() => result.current.images.updateImageRowTag(0, "typed"));
    await act(async () => create.answer());
    await waitForAutosave();
    expect(result.current.page.currentEffectName).toBe("Rain");
    expect(effectRows(server.find("Rain"), "image")).toEqual(["typed", "puddle"]);
    expect(server.names()).toContain("Fog");
  });
});

it.each([
  ["and stays open", false],
  ["after another one was opened", true],
])("saves an edit in a scheme whose delete fails %s", async (_case, leaves) => {
  const removal = server.hold.delete();
  const { open, result } = await openEffects("Rain");
  act(() => result.current.images.updateImageRowTag(0, "typed"));
  act(() => result.current.page.requestDeleteEffect());
  act(() => result.current.page.confirmDeleteEffect());
  await settle();
  if (leaves) await open("Snow");
  expect(repository.saveEffect).not.toHaveBeenCalled();
  await act(async () => removal.fail());
  await waitForAutosave();
  expect(effectRows(server.find("Rain"), "image")).toEqual(["typed", "puddle"]);
});
