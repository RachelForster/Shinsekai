import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

describe("a translation that ends after its group was left", () => {
  /** Starts the translation of Rain, types a tag there and opens Snow. */
  async function typeAndLeave(before?: (page: Awaited<ReturnType<typeof openBackgrounds>>) => Promise<void>) {
    const translation = server.hold.translate();
    const page = await openBackgrounds("Rain");
    act(() => page.result.current.info.handleTranslate());
    await waitFor(() => expect(repository.translateBackgroundFields).toHaveBeenCalled());
    await before?.(page);
    act(() => page.result.current.bgm.updateBgmRowTag(0, "typed"));
    await page.open("Snow");
    return { ...page, translation };
  }

  async function expectTypedAndTranslated({ open, result }: Awaited<ReturnType<typeof typeAndLeave>>) {
    await open("Rain");
    expect(result.current.bgm.bgmRowTags).toEqual(["typed", "low (fr)"]);
    expect(result.current.images.imageRowTags.slice(0, 2)).toEqual(["street (fr)", "roof (fr)"]);
    await waitForAutosave();
    expect(trackTags(server.find("Rain"))).toEqual(["typed", "low (fr)"]);
    expect(imageTags(server.find("Rain")).slice(0, 2)).toEqual(["street (fr)", "roof (fr)"]);
  }

  it("keeps a typed tag whose save is still running, and is not undone by that save", async () => {
    const save = server.hold.save();
    const page = await typeAndLeave();
    await waitFor(() => expect(repository.saveBackground).toHaveBeenCalledTimes(1));
    await act(async () => page.translation.answer());
    await settle();
    await act(async () => save.answer());
    await settle();
    await expectTypedAndTranslated(page);
  });

  it("keeps a typed tag that could not be saved", async () => {
    const save = server.hold.save();
    const page = await typeAndLeave();
    await waitFor(() => expect(repository.saveBackground).toHaveBeenCalledTimes(1));
    await act(async () => save.fail());
    await act(async () => page.translation.answer());
    await settle();
    await expectTypedAndTranslated(page);
  });

  it("keeps a typed tag that waits for the group's own upload", async () => {
    const upload = server.hold.upload();
    const page = await typeAndLeave(async ({ result }) => {
      act(() => result.current.images.uploadImages(["D:/new.png"]));
      await waitFor(() => expect(repository.uploadBackgroundImages).toHaveBeenCalled());
    });
    await act(async () => page.translation.answer());
    await settle();
    await act(async () => upload.answer());
    await settle();
    await expectTypedAndTranslated(page);
    expect(server.find("Rain").sprites).toHaveLength(3);
  });

  it("does not undo what is typed in the group when it is open again before the tags are saved", async () => {
    const saveTags = server.hold.saveImageTags();
    const { open, result, translation } = await typeAndLeave();
    await act(async () => translation.answer());
    await waitFor(() => expect(repository.saveBackgroundImageTags).toHaveBeenCalled());
    await open("Rain");
    act(() => result.current.images.updateImageRowTag(0, "typed too"));
    await act(async () => saveTags.answer());
    await settle();
    expect(result.current.images.imageRowTags).toEqual(["typed too", "roof (fr)"]);
    await waitForAutosave();
    expect(imageTags(server.find("Rain"))).toEqual(["typed too", "roof (fr)"]);
    expect(trackTags(server.find("Rain"))[0]).toBe("typed");
  });
});

describe("a translation during which files are added and removed", () => {
  it.each([
    ["in the open group", false],
    ["in a group that was left", true],
  ])("still reaches the rows it was made for %s", async (_case, leaves) => {
    const translation = server.hold.translate();
    const { open, result } = await openBackgrounds("Rain");
    act(() => result.current.info.handleTranslate());
    await waitFor(() => expect(repository.translateBackgroundFields).toHaveBeenCalled());
    act(() => result.current.images.uploadImages(["D:/new.png"]));
    await waitFor(() => expect(result.current.images.imageRowTags).toEqual(["street", "roof", ""]));
    act(() => result.current.images.updateImageRowTag(2, "typed"));
    act(() => result.current.bgm.handleBgmDelete(0));
    act(() => result.current.bgm.confirmPendingDelete());
    await waitFor(() => expect(result.current.bgm.bgmRowTags).toEqual(["low"]));
    if (leaves) await open("Snow");
    await waitForAutosave();
    await act(async () => translation.answer());
    await waitForAutosave();

    expect(imageTags(server.find("Rain"))).toEqual(["street (fr)", "roof (fr)", "typed"]);
    expect(trackTags(server.find("Rain"))).toEqual(["low (fr)"]);
    await open("Rain");
    expect(result.current.images.imageRowTags).toEqual(["street (fr)", "roof (fr)", "typed"]);
  });
});
