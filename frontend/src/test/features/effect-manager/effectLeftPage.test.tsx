import { StrictMode } from "react";
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

let server: ReturnType<typeof startEffectServer>;

beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
  server = startEffectServer(repository, [
    effectScheme("Rain", ["cloud", "puddle"], ["drops", "thunder", "gutter"], ["fog", "mist"]),
    effectScheme("Snow", ["flake"], ["wind"]),
  ]);
});

afterEach(cleanup);

it("saves a prompt that was typed during an upload once that has ended, although the page was left", async () => {
  const upload = server.hold.uploadImages();
  const { leave, result } = await openEffects("Rain");
  act(() => result.current.images.uploadImages(["D:/new"]));
  await settle();
  act(() => result.current.images.updateImageRowTag(0, "typed"));
  leave();
  await settle();
  expect(repository.saveEffect).not.toHaveBeenCalled();
  await act(async () => upload.answer());
  await waitFor(() => expect(effectRows(server.find("Rain"), "image")).toEqual(["typed", "puddle", ""]));
});

it("shows a new sound when the page is opened again before its upload ends, next to a prompt that was typed meanwhile", async () => {
  const upload = server.hold.uploadAudio();
  const { client, leave, result } = await openEffects("Rain");
  act(() => result.current.audio.uploadAudio(["D:/new"]));
  await settle();
  leave();
  const again = await openEffects("Rain", client);
  act(() => again.result.current.audio.updateAudioRowTag(1, "typed"));
  await act(async () => upload.answer());
  await waitFor(() => expect(again.result.current.audio.audioRowTags).toEqual(["drops", "typed", "gutter", ""]));
  await waitForAutosave();
  expect(again.result.current.page.draft.audio_list).toEqual(server.find("Rain").audio_list);
  expect(effectRows(server.find("Rain"), "audio")).toEqual(["drops", "typed", "gutter", ""]);
});

it("shows a prompt that is still being saved when the page is opened again, also when React runs effects twice", async () => {
  const save = server.hold.save();
  const { client, leave, result } = await openEffects("Rain");
  act(() => result.current.images.updateImageRowTag(0, "typed"));
  leave();
  const again = await openEffects("Rain", client, StrictMode);
  expect(effectRows(again.result.current.page.draft, "image")).toEqual(["typed", "puddle"]);
  await act(async () => save.answer());
  await waitForAutosave();
  expect(effectRows(again.result.current.page.draft, "image")).toEqual(["typed", "puddle"]);
  expect(effectRows(server.find("Rain"), "image")).toEqual(["typed", "puddle"]);
});

it("shows the new name when another scheme was opened in between, before the rename is saved", async () => {
  const rename = server.hold.save();
  const { open, result } = await openEffects("Rain");
  act(() => result.current.page.updateField("name", "Storm"));
  act(() => result.current.page.confirmIdentityName());
  await open("Snow");
  await open("Rain");
  await act(async () => rename.answer());
  await waitFor(() => expect(result.current.page.currentEffectName).toBe("Storm"));
  expect(result.current.page.draft.name).toBe("Storm");
  expect(result.current.page.nameDirty).toBe(false);
});

describe("the page is opened again before a rename is saved", () => {
  async function renameAndReturn() {
    const rename = server.hold.save();
    const { client, leave, result } = await openEffects("Rain");
    act(() => result.current.page.updateField("name", "Storm"));
    act(() => result.current.page.confirmIdentityName());
    await settle();
    leave();
    const { result: again } = await openEffects("Rain", client);
    return { again, answer: () => act(async () => rename.answer()) };
  }

  it("shows the new name and the files from its folder, next to a prompt that was typed meanwhile", async () => {
    const { again, answer } = await renameAndReturn();
    act(() => again.current.images.updateImageRowTag(0, "typed"));
    await answer();
    await waitFor(() => expect(again.current.page.currentEffectName).toBe("Storm"));
    expect(again.current.page.draft.name).toBe("Storm");
    expect(again.current.page.nameDirty).toBe(false);
    expect(again.current.page.draft.image_list).toEqual(server.find("Storm").image_list);
    expect(effectRows(again.current.page.draft, "image")).toEqual(["typed", "puddle"]);
  });

  it("keeps another name that was typed meanwhile", async () => {
    const { again, answer } = await renameAndReturn();
    act(() => again.current.page.updateField("name", "Fog"));
    await answer();
    await waitFor(() => expect(again.current.page.currentEffectName).toBe("Storm"));
    expect(again.current.page.draft.name).toBe("Fog");
    expect(again.current.page.nameDirty).toBe(true);
  });
});

describe("work on the files of a scheme", () => {
  it("does not wait for an upload in another scheme", async () => {
    const upload = server.hold.uploadImages();
    const { open, result } = await openEffects("Rain");
    act(() => result.current.images.uploadImages(["D:/new"]));
    await open("Snow");
    act(() => result.current.images.deleteImage(0));
    await waitFor(() => expect(server.find("Snow").image_list).toHaveLength(0));
    await act(async () => upload.answer());
    await waitFor(() => expect(server.find("Rain").image_list).toHaveLength(3));
  });

  it("finds its scheme by the new name after it has waited for its turn", async () => {
    const upload = server.hold.uploadImages();
    const { result } = await openEffects("Rain");
    act(() => result.current.images.uploadImages(["D:/new"]));
    act(() => result.current.images.deleteImage(0));
    await act(async () => upload.handle());
    act(() => result.current.page.updateField("name", "Storm"));
    act(() => result.current.page.confirmIdentityName());
    await waitFor(() => expect(result.current.page.currentEffectName).toBe("Storm"));
    await act(async () => upload.answer());
    await waitFor(() => expect(repository.deleteEffectImage).toHaveBeenCalledWith("Storm", 0));
    expect(effectRows(server.find("Storm"), "image")).toEqual(["puddle", ""]);
  });

  it("keeps the prompts with their sounds when only some of several sounds can be deleted", async () => {
    const { result } = await openEffects("Rain");
    server.hold.deleteAudio().answer();
    server.hold.deleteAudio().fail();
    act(() => result.current.audio.toggleAudioSelection(0, true));
    act(() => result.current.audio.toggleAudioSelection(1, true));
    act(() => result.current.audio.requestDeleteSelectedAudio());
    act(() => result.current.audio.confirmPendingAudioDelete());
    await waitFor(() => expect(result.current.audio.audioRowTags).toEqual(["drops", "gutter"]));
    act(() => result.current.audio.updateAudioRowTag(1, "typed"));
    await waitForAutosave();
    expect(effectRows(server.find("Rain"), "audio")).toEqual(["drops", "typed"]);
  });
});

it("shows the ambience from the folder of the new name after a rename, with what was typed in it", async () => {
  const { result } = await openEffects("Rain");
  act(() => result.current.ambient.updateAmbientRowTag(0, "typed"));
  act(() => result.current.page.updateField("name", "Storm"));
  act(() => result.current.page.confirmIdentityName());
  await waitFor(() => expect(result.current.page.currentEffectName).toBe("Storm"));
  expect(result.current.page.draft.ambient_list).toEqual(server.find("Storm").ambient_list);
  expect(effectRows(result.current.page.draft, "ambient")).toEqual(["typed", "mist"]);
});

it("opens an imported scheme when nothing was typed in a new form", async () => {
  const { result } = await openEffects("Rain");
  act(() => result.current.page.startCreatingEffect());
  act(() => result.current.page.importEffects(["Fog"]));
  await waitFor(() => expect(result.current.page.currentEffectName).toBe("Fog"));
  expect(result.current.page.isCreating).toBe(false);
});

it("leaves a form alone that shows because there are no schemes, when something was typed in it", async () => {
  server = startEffectServer(repository, []);
  const pack = server.hold.import();
  const { result } = await openEffects();
  act(() => result.current.page.importEffects(["Fog"]));
  act(() => result.current.page.updateField("name", "typed"));
  await act(async () => pack.answer());
  await waitFor(() => expect(result.current.page.data.map((item) => item.name)).toEqual(["Fog"]));
  expect(result.current.page.isCreating).toBe(true);
  expect(result.current.page.draft.name).toBe("typed");
});
