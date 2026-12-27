import { StrictMode } from "react";
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { numberedTags } from "../../../shared/assets/assetText";
import {
  backgroundGroup,
  imageTags,
  openBackgrounds,
  settle,
  trackTags,
  waitForAutosave,
} from "./backgroundControllers";
import { startBackgroundServer } from "./backgroundServer";

const repository = vi.hoisted(() => ({
  autoLabelBackgroundImages: vi.fn(),
  deleteBackground: vi.fn(),
  deleteBackgroundBgm: vi.fn(),
  deleteBackgroundImage: vi.fn(),
  importBackgrounds: vi.fn(),
  listBackgrounds: vi.fn(),
  saveBackground: vi.fn(),
  saveBackgroundBgmTags: vi.fn(),
  saveBackgroundImageTags: vi.fn(),
  translateBackgroundFields: vi.fn(),
  uploadBackgroundBgm: vi.fn(),
  uploadBackgroundImages: vi.fn(),
}));

vi.mock("../../../entities/background/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/background/repository")>()),
  ...repository,
}));

vi.mock("../../../features/media-auto-label/useVisionAvailability", () => ({ useVisionAvailability: () => true }));

type OpenPage = Awaited<ReturnType<typeof openBackgrounds>>["result"];

let server: ReturnType<typeof startBackgroundServer>;

beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
  server = startBackgroundServer(repository, [
    backgroundGroup("Rain", ["street", "roof"], ["calm", "low"]),
    backgroundGroup("Snow", ["hill"], ["quiet"]),
  ]);
});

afterEach(cleanup);

const deleteImage = (result: OpenPage, index: number) => {
  act(() => result.current.images.handleImageDelete(index));
  act(() => result.current.images.confirmPendingDelete());
};

describe("the page is left while an upload runs", () => {
  const edits = {
    "a tag that was typed": (result: OpenPage) => act(() => result.current.bgm.updateBgmRowTag(0, "typed")),
    "batch tags that were confirmed": (result: OpenPage) =>
      act(() => result.current.page.saveBulkTags("bgm_tags", numberedTags("音乐", ["typed", "low"]))),
  };

  it.each(Object.entries(edits))("saves %s once the upload has ended", async (_name, edit) => {
    const upload = server.hold.upload();
    const { leave, result } = await openBackgrounds("Rain");
    act(() => result.current.images.uploadImages(["D:/new.png"]));
    await settle();
    edit(result);
    leave();
    await settle();
    expect(repository.saveBackground).not.toHaveBeenCalled();
    await act(async () => upload.answer());
    await waitFor(() => expect(trackTags(server.find("Rain"))).toEqual(["typed", "low"]));
    expect(server.find("Rain").sprites).toHaveLength(3);
  });

  it("saves a tag that was typed during a delete for the picture it was typed for", async () => {
    const removal = server.hold.deleteImage();
    const { leave, result } = await openBackgrounds("Rain");
    deleteImage(result, 0);
    await settle();
    act(() => result.current.images.updateImageRowTag(1, "typed"));
    leave();
    await act(async () => removal.answer());
    await waitFor(() => expect(imageTags(server.find("Rain"))).toEqual(["typed"]));
  });

  it("shows the typed tag when the page is opened again before that", async () => {
    const upload = server.hold.upload();
    const { client, leave, result } = await openBackgrounds("Rain");
    act(() => result.current.images.uploadImages(["D:/new.png"]));
    await settle();
    act(() => result.current.bgm.updateBgmRowTag(0, "typed"));
    leave();
    const again = await openBackgrounds("Rain", client);
    expect(again.result.current.bgm.bgmRowTags).toEqual(["typed", "low"]);
    await act(async () => upload.answer());
    await waitForAutosave();
    expect(again.result.current.bgm.bgmRowTags).toEqual(["typed", "low"]);
    expect(trackTags(server.find("Rain"))).toEqual(["typed", "low"]);
  });

  it("shows the new picture when the page is opened again before that, next to a tag that was typed meanwhile", async () => {
    const upload = server.hold.upload();
    const { client, leave, result } = await openBackgrounds("Rain");
    act(() => result.current.images.uploadImages(["D:/new.png"]));
    await settle();
    leave();
    const again = await openBackgrounds("Rain", client);
    act(() => again.result.current.images.updateImageRowTag(1, "typed"));
    await act(async () => upload.answer());
    await waitFor(() => expect(again.result.current.images.imageRowTags).toEqual(["street", "typed", ""]));
    await waitForAutosave();
    expect(again.result.current.page.currentDraft.sprites).toEqual(server.find("Rain").sprites);
    expect(imageTags(server.find("Rain"))).toEqual(["street", "typed", ""]);
  });

  it("leaves another group alone that is open in the page that was opened again", async () => {
    const upload = server.hold.upload();
    const { client, leave, result } = await openBackgrounds("Rain");
    act(() => result.current.images.uploadImages(["D:/new.png"]));
    await settle();
    leave();
    const again = await openBackgrounds("Snow", client);
    await act(async () => upload.answer());
    await waitFor(() => expect(again.result.current.page.data[0].sprites).toHaveLength(3));
    expect(again.result.current.page.currentDraft.sprites).toHaveLength(1);
    await again.open("Rain");
    expect(again.result.current.page.currentDraft.sprites).toHaveLength(3);
  });

  it("saves the typed tag of a group that was renamed at the same time under its new name", async () => {
    const rename = server.hold.save();
    const { leave, result } = await openBackgrounds("Rain");
    act(() => result.current.page.updateField("name", "Storm"));
    act(() => result.current.page.confirmIdentityField("name"));
    await settle();
    act(() => result.current.bgm.updateBgmRowTag(0, "typed"));
    leave();
    await act(async () => rename.answer());
    await waitFor(() => expect(trackTags(server.find("Storm"))).toEqual(["typed", "low"]));
    expect(server.names()).toEqual(["Storm", "Snow"]);
  });

  it.each([
    { dirty: "nameDirty", field: "name", renamed: "Storm" },
    { dirty: "spritePrefixDirty", field: "sprite_prefix", renamed: "storm" },
  ] as const)(
    "shows the new $field when the page is opened again before it is saved, next to a typed tag",
    async ({ dirty, field, renamed }) => {
      const rename = server.hold.save();
      const { client, leave, result } = await openBackgrounds("Rain");
      act(() => result.current.page.updateField(field, renamed));
      act(() => result.current.page.confirmIdentityField(field));
      await settle();
      leave();
      const again = await openBackgrounds("Rain", client);
      act(() => again.result.current.bgm.updateBgmRowTag(0, "typed"));
      await act(async () => rename.answer());
      await waitFor(() => expect(again.result.current.page.data[0][field]).toBe(renamed));
      expect(again.result.current.page.currentDraft[field]).toBe(renamed);
      expect(again.result.current.page[dirty]).toBe(false);
      expect(again.result.current.bgm.bgmRowTags).toEqual(["typed", "low"]);
    },
  );

  it("keeps another name that is typed when the page is opened again before a rename is saved", async () => {
    const rename = server.hold.save();
    const { client, leave, result } = await openBackgrounds("Rain");
    act(() => result.current.page.updateField("name", "Storm"));
    act(() => result.current.page.confirmIdentityField("name"));
    await settle();
    leave();
    const again = await openBackgrounds("Rain", client);
    act(() => again.result.current.page.updateField("name", "Fog"));
    await act(async () => rename.answer());
    await waitFor(() => expect(again.result.current.page.currentBackgroundName).toBe("Storm"));
    expect(again.result.current.page.currentDraft.name).toBe("Fog");
    expect(again.result.current.page.nameDirty).toBe(true);
  });

  it("shows a tag that is still being saved when the page is opened again, also when React runs effects twice", async () => {
    const save = server.hold.save();
    const { client, leave, result } = await openBackgrounds("Rain");
    act(() => result.current.bgm.updateBgmRowTag(0, "typed"));
    leave();
    const again = await openBackgrounds("Rain", client, StrictMode);
    expect(again.result.current.bgm.bgmRowTags).toEqual(["typed", "low"]);
    await act(async () => save.answer());
    await waitForAutosave();
    expect(again.result.current.bgm.bgmRowTags).toEqual(["typed", "low"]);
    expect(trackTags(server.find("Rain"))).toEqual(["typed", "low"]);
  });

  it("does not keep a tag that is saved: another device may have changed it since", async () => {
    const { client, leave, result } = await openBackgrounds("Rain");
    act(() => result.current.bgm.updateBgmRowTag(0, "typed"));
    leave();
    await waitFor(() => expect(trackTags(server.find("Rain"))).toEqual(["typed", "low"]));
    await settle();
    server.change("Rain", { bgm_tags: numberedTags("音乐", ["elsewhere", "low"]) });
    await act(() => client.refetchQueries({ queryKey: ["backgrounds"], type: "all" }));
    const again = await openBackgrounds("Rain", client);
    await waitFor(() => expect(again.result.current.bgm.bgmRowTags).toEqual(["elsewhere", "low"]));
    await waitForAutosave();
    expect(trackTags(server.find("Rain"))).toEqual(["elsewhere", "low"]);
  });
});

describe("work on the files of a group", () => {
  it("does not wait for an upload in another group", async () => {
    const upload = server.hold.upload();
    const { open, result } = await openBackgrounds("Rain");
    act(() => result.current.images.uploadImages(["D:/new.png"]));
    await open("Snow");
    deleteImage(result, 0);
    await waitFor(() => expect(server.find("Snow").sprites).toHaveLength(0));
    await act(async () => upload.answer());
    await waitFor(() => expect(server.find("Rain").sprites).toHaveLength(3));
  });

  it("finds its group by the new name after it has waited for its turn", async () => {
    const upload = server.hold.upload();
    const { result } = await openBackgrounds("Rain");
    act(() => result.current.images.uploadImages(["D:/new.png"]));
    deleteImage(result, 0);
    await act(async () => upload.handle());
    act(() => result.current.page.updateField("name", "Storm"));
    act(() => result.current.page.confirmIdentityField("name"));
    await waitFor(() => expect(result.current.page.currentBackgroundName).toBe("Storm"));
    await act(async () => upload.answer());
    await waitFor(() => expect(repository.deleteBackgroundImage).toHaveBeenCalledWith("Storm", 0));
    expect(imageTags(server.find("Storm"))).toEqual(["roof", ""]);
  });

  it("keeps the tags with their tracks when only some of several tracks can be deleted", async () => {
    server.change("Rain", backgroundGroup("Rain", ["street"], ["a", "b", "c", "d"]));
    const { result } = await openBackgrounds("Rain");
    server.hold.deleteTrack().answer();
    server.hold.deleteTrack().fail();
    act(() => result.current.bgm.toggleBgmSelection(0, true));
    act(() => result.current.bgm.toggleBgmSelection(2, true));
    act(() => result.current.bgm.requestBatchDelete());
    act(() => result.current.bgm.confirmPendingDelete());
    await waitFor(() => expect(result.current.bgm.bgmRowTags).toEqual(["a", "b", "d"]));
    act(() => result.current.bgm.updateBgmRowTag(0, "typed"));
    await waitForAutosave();
    expect(trackTags(server.find("Rain"))).toEqual(["typed", "b", "d"]);
  });
});

it("shows the new name when another group was opened in between, before the rename is saved", async () => {
  const rename = server.hold.save();
  const { open, result } = await openBackgrounds("Rain");
  act(() => result.current.page.updateField("name", "Storm"));
  act(() => result.current.page.confirmIdentityField("name"));
  await open("Snow");
  await open("Rain");
  await act(async () => rename.answer());
  await waitFor(() => expect(result.current.page.currentBackgroundName).toBe("Storm"));
  expect(result.current.page.currentDraft.name).toBe("Storm");
  expect(result.current.page.nameDirty).toBe(false);
});

it("keeps the new name when batch tags are confirmed while a rename runs", async () => {
  const rename = server.hold.save();
  const { result } = await openBackgrounds("Rain");
  act(() => result.current.page.updateField("name", "Storm"));
  act(() => result.current.page.confirmIdentityField("name"));
  await settle();
  act(() => result.current.page.saveBulkTags("bg_tags", numberedTags("场景", ["harbour", "pier"])));
  await act(async () => rename.answer());
  await waitForAutosave();
  expect(server.names()).toEqual(["Storm", "Snow"]);
  expect(imageTags(server.find("Storm"))).toEqual(["harbour", "pier"]);
});

it("does not bring a group back by text that was kept for it while several groups are deleted", async () => {
  const save = server.hold.save();
  const upload = server.hold.upload();
  const { open, result } = await openBackgrounds("Rain");
  act(() => result.current.bgm.updateBgmRowTag(0, "typed"));
  await waitForAutosave();
  act(() => result.current.images.uploadImages(["D:/new.png"]));
  act(() => result.current.bgm.updateBgmRowTag(0, "later"));
  await open("Snow");
  server.hold.delete().answer();
  const lastDelete = server.hold.delete();
  const { batchDeleteBackgrounds, data } = result.current.page;
  let batch: ReturnType<NonNullable<typeof batchDeleteBackgrounds>> | undefined;
  act(() => {
    batch = batchDeleteBackgrounds?.(data, { onProgress: () => undefined, signal: new AbortController().signal });
  });
  await act(async () => save.answer());
  await waitFor(() => expect(repository.deleteBackground).toHaveBeenCalledTimes(2));
  await act(async () => upload.fail());
  await settle();
  await act(async () => lastDelete.answer());
  await act(async () => void (await batch));
  await waitForAutosave();
  expect(server.names()).toEqual([]);
});

describe("an import", () => {
  it("leaves a form alone that shows because there are no groups, when something was typed in it", async () => {
    server = startBackgroundServer(repository, []);
    const pack = server.hold.import();
    const { result } = await openBackgrounds();
    act(() => result.current.page.importBackgrounds(["Fog"]));
    act(() => result.current.page.updateField("name", "typed"));
    expect(result.current.page.isCreating).toBe(true);
    await act(async () => pack.answer());
    await waitFor(() => expect(result.current.page.data.map((item) => item.name)).toEqual(["Fog"]));
    expect(result.current.page.inCreateMode).toBe(true);
    expect(result.current.page.currentDraft.name).toBe("typed");
  });

  it("opens what it brought when nothing was typed in a new form", async () => {
    const { result } = await openBackgrounds("Rain");
    act(() => result.current.page.startCreatingBackground());
    act(() => result.current.page.importBackgrounds(["Fog"]));
    await waitFor(() => expect(result.current.page.currentBackgroundName).toBe("Fog"));
    expect(result.current.page.isCreating).toBe(false);
  });
});
