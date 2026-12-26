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

describe("a tag that is put back while a request with other text is running", () => {
  const requests = {
    "a rename": (result: Awaited<ReturnType<typeof openBackgrounds>>["result"]) => {
      act(() => result.current.page.updateField("name", "Storm"));
      act(() => result.current.page.confirmIdentityField("name"));
    },
    "a save of batch tags": (result: Awaited<ReturnType<typeof openBackgrounds>>["result"]) =>
      act(() => result.current.page.saveBulkTags("bg_tags", numberedTags("场景", ["mistake", "roof"]))),
    "a save of the picture tags": (result: Awaited<ReturnType<typeof openBackgrounds>>["result"]) =>
      act(() => result.current.images.handleSaveImageTags()),
  };

  it.each(Object.entries(requests))("ends up saved after %s, also when the group was left", async (name, request) => {
    const running = name === "a save of the picture tags" ? server.hold.saveImageTags() : server.hold.save();
    const { open, result } = await openBackgrounds("Rain");
    act(() => result.current.images.updateImageRowTag(0, "mistake"));
    request(result);
    await settle();
    act(() => result.current.images.updateImageRowTag(0, "street"));
    await open("Snow");
    await act(async () => running.answer());
    await waitForAutosave();
    expect(repository.saveBackground.mock.calls.length + repository.saveBackgroundImageTags.mock.calls.length).toBe(2);
    expect(imageTags(server.find(name === "a rename" ? "Storm" : "Rain"))).toEqual(["street", "roof"]);
  });
});

it("keeps a track tag that is put back while an upload with other text is running", async () => {
  const upload = server.hold.uploadTracks();
  const { result } = await openBackgrounds("Rain");
  act(() => result.current.bgm.updateBgmRowTag(0, "mistake"));
  act(() => result.current.bgm.uploadBgm(["D:/new.mp3"]));
  await settle();
  act(() => result.current.bgm.updateBgmRowTag(0, "calm"));
  await act(async () => upload.answer());
  await waitForAutosave();
  expect(trackTags(server.find("Rain"))).toEqual(["calm", "low", ""]);
});

describe("tags that were saved elsewhere", () => {
  it.each(["upload", "delete"])("stay when a picture %s ends in a group where nothing was typed", async (work) => {
    const { result } = await openBackgrounds("Rain");
    server.change("Rain", { bg_tags: numberedTags("场景", ["harbour", "pier"]) });
    if (work === "upload") {
      act(() => result.current.images.uploadImages(["D:/new.png"]));
    } else {
      act(() => result.current.images.handleImageDelete(0));
      act(() => result.current.images.confirmPendingDelete());
    }
    await settle();
    await waitForAutosave();
    const expected = work === "upload" ? ["harbour", "pier", ""] : ["pier"];
    expect(result.current.images.imageRowTags).toEqual(expected);
    expect(imageTags(server.find("Rain"))).toEqual(expected);
  });

  it.each(["the list", "an upload"])(
    "stay when %s brings the labels before the labelling itself ends",
    async (what) => {
      server.change("Rain", { bg_tags: numberedTags("场景", ["", ""]) });
      const labelling = server.hold.label();
      const { client, result } = await openBackgrounds("Rain");
      act(() => result.current.images.handleAutoLabel());
      await waitFor(() => expect(repository.autoLabelBackgroundImages).toHaveBeenCalled());
      await act(async () => labelling.handle());
      if (what === "the list") {
        await act(() => client.invalidateQueries({ queryKey: ["backgrounds"] }));
      } else {
        act(() => result.current.bgm.uploadBgm(["D:/new.mp3"]));
        await waitFor(() => expect(result.current.bgm.bgmRowTags).toHaveLength(3));
      }
      await act(async () => labelling.answer());
      await waitForAutosave();
      expect(result.current.images.imageRowTags).toEqual(["label 1", "label 2"]);
      expect(imageTags(server.find("Rain"))).toEqual(["label 1", "label 2"]);
    },
  );
});

it.each([
  ["and the group stays open", false],
  ["and the group is left", true],
])("keeps the tags with their tracks when music is added during a delete %s", async (_case, leaves) => {
  const removal = server.hold.deleteTrack();
  const upload = server.hold.uploadTracks();
  const { open, result } = await openBackgrounds("Rain");
  act(() => result.current.bgm.updateBgmRowTag(1, "typed"));
  act(() => result.current.bgm.handleBgmDelete(0));
  act(() => result.current.bgm.confirmPendingDelete());
  await waitFor(() => expect(repository.deleteBackgroundBgm).toHaveBeenCalled());
  await act(async () => removal.handle());
  act(() => result.current.bgm.uploadBgm(["D:/new.mp3"]));
  await settle();
  if (leaves) await open("Snow");
  await act(async () => removal.answer());
  await act(async () => upload.answer());
  await waitForAutosave();
  expect(server.find("Rain").bgm_list).toEqual(["D:/Rain-2.mp3", "D:/new.mp3"]);
  expect(trackTags(server.find("Rain"))).toEqual(["typed", ""]);
});

describe("a list that was asked for before a save and arrives after it", () => {
  it("does not bring the old text of a closed group back", async () => {
    const upload = server.hold.upload();
    const { open, result } = await openBackgrounds("Rain");
    act(() => result.current.images.uploadImages(["D:/new.png"]));
    await waitFor(() => expect(repository.uploadBackgroundImages).toHaveBeenCalled());
    act(() => result.current.bgm.updateBgmRowTag(0, "typed"));
    await open("Snow");
    const list = server.hold.list();
    const save = server.hold.save();
    await act(async () => upload.answer());
    await waitFor(() => expect(repository.saveBackground).toHaveBeenCalledTimes(1));
    await act(async () => list.handle());
    await act(async () => save.answer());
    await settle();
    await act(async () => list.answer());
    await settle();

    await open("Rain");
    expect(result.current.bgm.bgmRowTags).toEqual(["typed", "low"]);
    act(() => result.current.bgm.updateBgmRowTag(1, "next"));
    await waitForAutosave();
    expect(trackTags(server.find("Rain"))).toEqual(["typed", "next"]);
  });

  it("does not undo a rename or a new group", async () => {
    const { client, result } = await openBackgrounds("Rain");
    const older = server.hold.list();
    act(() => void client.invalidateQueries({ queryKey: ["backgrounds"] }));
    await act(async () => older.handle());
    act(() => result.current.page.updateField("name", "Storm"));
    act(() => result.current.page.confirmIdentityField("name"));
    await waitFor(() => expect(result.current.page.currentBackgroundName).toBe("Storm"));
    await act(async () => older.answer());
    await settle();
    expect(result.current.page.selected?.name).toBe("Storm");

    const oldest = server.hold.list();
    act(() => void client.invalidateQueries({ queryKey: ["backgrounds"] }));
    await act(async () => oldest.handle());
    act(() => result.current.page.startCreatingBackground());
    act(() => result.current.page.updateField("name", "Fog"));
    act(() => result.current.page.saveDraft());
    await waitFor(() => expect(result.current.page.currentBackgroundName).toBe("Fog"));
    await act(async () => oldest.answer());
    await settle();
    expect(result.current.page.selected?.name).toBe("Fog");
  });
});

describe("a rename", () => {
  it.each(["the rename", "the save before it"])(
    "does not bring a deleted group back while %s runs",
    async (running) => {
      const call = server.hold.save();
      const { result } = await openBackgrounds("Rain");
      if (running === "the save before it") {
        act(() => result.current.bgm.updateBgmRowTag(0, "typed"));
        await waitForAutosave();
      }
      act(() => result.current.page.updateField("name", "Storm"));
      act(() => result.current.page.confirmIdentityField("name"));
      await waitFor(() => expect(repository.saveBackground).toHaveBeenCalledTimes(1));
      act(() => result.current.page.requestDeleteBackground());
      act(() => result.current.page.confirmDeleteBackground());
      await settle();
      await act(async () => call.answer());
      await waitForAutosave();
      expect(server.names()).toEqual(["Snow"]);
      expect(result.current.page.data.map((item) => item.name)).toEqual(["Snow"]);
    },
  );

  it("is not undone by the late answer of a save of tags", async () => {
    const saveTags = server.hold.saveImageTags();
    const { result } = await openBackgrounds("Rain");
    act(() => result.current.images.handleSaveImageTags());
    await waitFor(() => expect(repository.saveBackgroundImageTags).toHaveBeenCalled());
    await act(async () => saveTags.handle());
    act(() => result.current.page.updateField("name", "Storm"));
    act(() => result.current.page.confirmIdentityField("name"));
    await waitFor(() => expect(result.current.page.currentBackgroundName).toBe("Storm"));
    const list = server.hold.list();
    await act(async () => saveTags.answer());
    act(() => result.current.images.updateImageRowTag(0, "typed"));
    await waitForAutosave();
    await act(async () => list.answer());
    await settle();
    expect(server.names()).toEqual(["Storm", "Snow"]);
    expect(result.current.page.currentBackgroundName).toBe("Storm");
    expect(imageTags(server.find("Storm"))).toEqual(["typed", "roof"]);
  });

  it("leaves the tags with their pictures when it is answered before a delete that was handled first", async () => {
    const removal = server.hold.deleteImage();
    const { result } = await openBackgrounds("Rain");
    act(() => result.current.images.updateImageRowTag(1, "typed"));
    act(() => result.current.images.handleImageDelete(0));
    act(() => result.current.images.confirmPendingDelete());
    await settle();
    await act(async () => removal.handle());
    act(() => result.current.page.updateField("name", "Storm"));
    act(() => result.current.page.confirmIdentityField("name"));
    await waitFor(() => expect(result.current.page.currentBackgroundName).toBe("Storm"));
    await act(async () => removal.answer());
    await waitForAutosave();
    expect(result.current.images.imageRowTags).toEqual(["typed"]);
    expect(imageTags(server.find("Storm"))).toEqual(["typed"]);
  });

  it("can follow a rename to the name of a group that was deleted", async () => {
    const { open, result } = await openBackgrounds("Snow");
    act(() => result.current.page.requestDeleteBackground());
    act(() => result.current.page.confirmDeleteBackground());
    await waitFor(() => expect(result.current.page.data).toHaveLength(1));
    await open("Rain");
    for (const name of ["Snow", "Fog"]) {
      act(() => result.current.page.updateField("name", name));
      act(() => result.current.page.confirmIdentityField("name"));
      await settle();
    }
    expect(server.names()).toEqual(["Fog"]);
  });

  it("keeps its group open when the list brings the new name first", async () => {
    const rename = server.hold.save();
    const { client, result } = await openBackgrounds("Rain");
    act(() => result.current.page.updateField("name", "Storm"));
    act(() => result.current.page.confirmIdentityField("name"));
    await waitFor(() => expect(repository.saveBackground).toHaveBeenCalled());
    act(() => result.current.images.updateImageRowTag(0, "typed"));
    await act(async () => rename.handle());
    await act(() => client.invalidateQueries({ queryKey: ["backgrounds"] }));
    await settle();
    expect(result.current.images.imageRowTags).toEqual(["typed", "roof"]);
    await act(async () => rename.answer());
    act(() => result.current.images.updateImageRowTag(1, "later"));
    await waitForAutosave();
    expect(result.current.page.currentBackgroundName).toBe("Storm");
    expect(imageTags(server.find("Storm"))).toEqual(["typed", "later"]);
  });
});

it("keeps batch tags of pictures until a track is deleted, so that no tag moves to another track", async () => {
  const removal = server.hold.deleteTrack();
  const { result } = await openBackgrounds("Rain");
  act(() => result.current.bgm.handleBgmDelete(0));
  act(() => result.current.bgm.confirmPendingDelete());
  await settle();
  await act(async () => removal.handle());
  act(() => result.current.page.saveBulkTags("bg_tags", numberedTags("场景", ["harbour", "pier"])));
  await settle();
  expect(repository.saveBackground).not.toHaveBeenCalled();
  await act(async () => removal.answer());
  await waitForAutosave();
  expect(trackTags(server.find("Rain"))).toEqual(["low"]);
  expect(imageTags(server.find("Rain"))).toEqual(["harbour", "pier"]);
});

it("does not bring a deleted group back by the late answer of its own upload", async () => {
  const removal = server.hold.delete();
  const upload = server.hold.uploadTracks();
  const { open, result } = await openBackgrounds("Rain");
  act(() => result.current.bgm.uploadBgm(["D:/new.mp3"]));
  await settle();
  act(() => result.current.bgm.updateBgmRowTag(0, "typed"));
  await act(async () => upload.handle());
  act(() => result.current.page.requestDeleteBackground());
  act(() => result.current.page.confirmDeleteBackground());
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

it("does not bring a group back by batch tags that are confirmed while it is being deleted", async () => {
  const removal = server.hold.delete();
  const { result } = await openBackgrounds("Rain");
  act(() => result.current.page.requestDeleteBackground());
  act(() => result.current.page.confirmDeleteBackground());
  await waitFor(() => expect(repository.deleteBackground).toHaveBeenCalled());
  await act(async () => removal.handle());
  act(() => result.current.page.saveBulkTags("bg_tags", numberedTags("场景", ["harbour", "pier"])));
  await settle();
  await act(async () => removal.answer());
  await waitForAutosave();
  expect(server.names()).toEqual(["Snow"]);
});

it("opens an imported group once the list has it, and saves nothing of it into the group that was open", async () => {
  const { result } = await openBackgrounds("Snow");
  const list = server.hold.list();
  act(() => result.current.page.importBackgrounds(["Fog"]));
  await waitForAutosave();
  await act(async () => list.answer());
  await waitFor(() => expect(result.current.page.selected?.name).toBe("Fog"));
  await waitForAutosave();
  expect(repository.saveBackground).not.toHaveBeenCalled();
  expect(imageTags(server.find("Snow"))).toEqual(["hill"]);
});

describe("a new form", () => {
  it("stays open with its text when an import ends", async () => {
    const pack = server.hold.import();
    const { result } = await openBackgrounds("Rain");
    act(() => result.current.page.importBackgrounds(["Fog"]));
    act(() => result.current.page.startCreatingBackground());
    act(() => result.current.page.updateField("name", "typed"));
    await act(async () => pack.answer());
    await waitFor(() => expect(result.current.page.data.map((item) => item.name)).toContain("Fog"));
    expect(result.current.page.isCreating).toBe(true);
    expect(result.current.page.currentDraft.name).toBe("typed");
  });

  it("leaves nothing to confirm in the folder that was suggested for it", async () => {
    const { result } = await openBackgrounds("Rain");
    act(() => result.current.page.startCreatingBackground());
    act(() => result.current.page.updateField("name", "Harbour"));
    const folder = result.current.page.currentDraft.sprite_prefix;
    act(() => result.current.page.saveDraft());
    await waitFor(() => expect(result.current.page.currentBackgroundName).toBe("Harbour"));
    expect(server.find("Harbour").sprite_prefix).toBe(folder);
    expect(result.current.page.currentDraft.sprite_prefix).toBe(folder);
    expect(result.current.page.spritePrefixDirty).toBe(false);
  });
});

it("saves an edit in the open group although an older rename of another one starts only then", async () => {
  const batchTags = server.hold.save();
  const { open, result } = await openBackgrounds("Rain");
  act(() => result.current.page.updateField("name", "Storm"));
  act(() => result.current.page.saveBulkTags("bg_tags", numberedTags("场景", ["harbour", "pier"])));
  await settle();
  act(() => result.current.page.confirmIdentityField("name"));
  await open("Snow");
  act(() => result.current.images.updateImageRowTag(0, "typed"));
  await act(async () => batchTags.answer());
  await waitForAutosave();
  expect(server.names()).toEqual(["Storm", "Snow"]);
  expect(imageTags(server.find("Snow"))).toEqual(["typed"]);
});
