import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Background } from "../../../entities/config/types";
import { useBackgroundBgmController } from "../../../features/background-manager/controllers/useBackgroundBgmController";
import { useBackgroundImagesController } from "../../../features/background-manager/controllers/useBackgroundImagesController";
import { useBackgroundInfoController } from "../../../features/background-manager/controllers/useBackgroundInfoController";
import { useBackgroundPageController } from "../../../features/background-manager/controllers/useBackgroundPageController";
import { tagContents } from "../../../shared/assets/assetText";
import { I18nProvider } from "../../../shared/i18n";
import { ToastProvider } from "../../../shared/ui";
import { deferred } from "./backgroundPhonePage";

const repository = vi.hoisted(() => ({
  autoLabelBackgroundImages: vi.fn(),
  deleteBackground: vi.fn(),
  deleteBackgroundBgm: vi.fn(),
  deleteBackgroundImage: vi.fn(),
  listBackgrounds: vi.fn(),
  saveBackground: vi.fn(),
  translateBackgroundFields: vi.fn(),
  uploadBackgroundBgm: vi.fn(),
  uploadBackgroundImages: vi.fn(),
}));

vi.mock("../../../entities/background/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/background/repository")>()),
  ...repository,
}));

vi.mock("../../../features/media-auto-label/useVisionAvailability", () => ({ useVisionAvailability: () => true }));

const rain: Background = {
  bg_tags: "场景 1：street\n场景 2：\n",
  bgm_list: ["D:/rain-1.mp3", "D:/rain-2.mp3"],
  bgm_tags: "音乐 1：calm\n音乐 2：low\n",
  id: "id-rain",
  name: "Rain",
  sprite_prefix: "rain",
  sprites: [{ path: "D:/rain-1.png" }, { path: "D:/rain-2.png" }],
};

/** What the server holds. */
let stored: Background;

/** The reply of a job: what the server holds by then, with the changes of the job. */
function answer(changes: Partial<Background>) {
  stored = { ...stored, ...changes };
  return structuredClone(stored);
}

async function openRain() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <I18nProvider language="en">{children}</I18nProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
  const { result } = renderHook(
    () => {
      const page = useBackgroundPageController();
      return {
        bgm: useBackgroundBgmController(page),
        images: useBackgroundImagesController(page),
        info: useBackgroundInfoController(page),
        page,
      };
    },
    { wrapper },
  );
  await waitFor(() => expect(result.current.page.currentDraft.name).toBe("Rain"));
  return result;
}

const imageTags = (background: Background) => tagContents(background.bg_tags, background.sprites.length);
const trackTags = (background: Background) => tagContents(background.bgm_tags, background.bgm_list.length);
const waitForAutosave = () => act(() => new Promise((resolve) => setTimeout(resolve, 750)));

beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
  stored = structuredClone(rain);
  repository.listBackgrounds.mockImplementation(async () => [structuredClone(stored)]);
  repository.saveBackground.mockImplementation(async (background: Background) => answer(background));
});

afterEach(cleanup);

describe("text that is typed in the open background group while its own work runs", () => {
  it("stays when uploaded pictures and music arrive", async () => {
    const pictures = deferred<Background>();
    const music = deferred<Background>();
    repository.uploadBackgroundImages.mockReturnValue(pictures.promise);
    repository.uploadBackgroundBgm.mockReturnValue(music.promise);
    const result = await openRain();
    act(() => result.current.images.uploadImages(["D:/new.png"]));
    act(() => result.current.bgm.uploadBgm(["D:/new.mp3"]));
    await waitFor(() => expect(repository.uploadBackgroundBgm).toHaveBeenCalled());
    act(() => result.current.images.updateImageRowTag(1, "typed scene"));
    act(() => result.current.bgm.updateBgmRowTag(1, "typed track"));

    await act(async () =>
      pictures.resolve(
        answer({ bg_tags: `${rain.bg_tags}场景 3：\n`, sprites: [...rain.sprites, { path: "D:/new.png" }] }),
      ),
    );
    await act(async () =>
      music.resolve(answer({ bgm_list: [...rain.bgm_list, "D:/new.mp3"], bgm_tags: `${rain.bgm_tags}音乐 3：\n` })),
    );
    expect(result.current.images.imageRowTags).toEqual(["street", "typed scene", ""]);
    expect(result.current.bgm.bgmRowTags).toEqual(["calm", "typed track", ""]);

    await waitForAutosave();
    expect(imageTags(stored)).toEqual(["street", "typed scene", ""]);
    expect(trackTags(stored)).toEqual(["calm", "typed track", ""]);
  });

  it("stays when a picture is deleted, and is saved", async () => {
    repository.deleteBackgroundImage.mockImplementation(async () =>
      answer({ bg_tags: "场景 1：\n", sprites: rain.sprites.slice(1) }),
    );
    const result = await openRain();
    act(() => result.current.images.updateImageRowTag(1, "typed"));
    act(() => result.current.images.handleImageDelete(0));
    act(() => result.current.images.confirmPendingDelete());
    await waitFor(() => expect(result.current.images.imageRowTags).toEqual(["typed"]));

    await waitForAutosave();
    expect(imageTags(stored)).toEqual(["typed"]);
  });

  it.each(["single tracks", "the chosen tracks"])(
    "stays when %s of the music are deleted, and is saved",
    async (what) => {
      repository.deleteBackgroundBgm.mockImplementation(async () =>
        answer({ bgm_list: rain.bgm_list.slice(1), bgm_tags: "音乐 1：low\n" }),
      );
      const result = await openRain();
      act(() => result.current.bgm.updateBgmRowTag(1, "typed"));
      act(() => result.current.bgm.toggleBgmSelection(0, true));
      act(() =>
        what === "single tracks" ? result.current.bgm.handleBgmDelete(0) : result.current.bgm.requestBatchDelete(),
      );
      act(() => result.current.bgm.confirmPendingDelete());
      await waitFor(() => expect(result.current.bgm.bgmRowTags).toEqual(["typed"]));

      await waitForAutosave();
      expect(trackTags(stored)).toEqual(["typed"]);
    },
  );

  it("stays when the smart labels arrive, which fill in the other pictures", async () => {
    stored = { ...stored, bg_tags: "场景 1：\n场景 2：\n" };
    const labels = deferred<unknown>();
    repository.autoLabelBackgroundImages.mockReturnValue(labels.promise);
    const result = await openRain();
    act(() => result.current.images.handleAutoLabel());
    await waitFor(() => expect(repository.autoLabelBackgroundImages).toHaveBeenCalled());
    act(() => result.current.images.updateImageRowTag(1, "typed"));
    const tags = "场景 1：a street\n场景 2：a roof\n";
    await act(async () =>
      labels.resolve({ annotatedCount: 2, failedCount: 0, skippedCount: 0, tags: answer({ bg_tags: tags }).bg_tags }),
    );

    expect(result.current.images.imageRowTags).toEqual(["a street", "typed"]);
    await waitForAutosave();
    expect(imageTags(stored)).toEqual(["a street", "typed"]);
  });

  it("stays when the translation arrives, which fills in the other fields", async () => {
    const translation = deferred<unknown>();
    repository.translateBackgroundFields.mockReturnValue(translation.promise);
    const result = await openRain();
    act(() => result.current.info.handleTranslate());
    await waitFor(() => expect(repository.translateBackgroundFields).toHaveBeenCalled());
    act(() => result.current.images.updateImageRowTag(0, "typed"));
    act(() => result.current.page.updateField("name", "Storm"));
    await act(async () =>
      translation.resolve({
        bgTags: "场景 1：rue\n场景 2：\n",
        bgmRowTags: ["calme", "bas"],
        bgmTags: "",
        name: "Pluie",
      }),
    );

    expect(result.current.page.currentDraft.name).toBe("Storm");
    expect(result.current.images.imageRowTags).toEqual(["typed", ""]);
    expect(result.current.bgm.bgmRowTags).toEqual(["calme", "bas"]);
  });

  it("stays when a rename ends, also in the name", async () => {
    const rename = deferred<Background>();
    const result = await openRain();
    act(() => result.current.page.updateField("name", "Storm"));
    repository.saveBackground.mockReturnValueOnce(rename.promise);
    act(() => result.current.page.confirmIdentityField("name"));
    await waitFor(() => expect(repository.saveBackground).toHaveBeenCalledTimes(1));
    act(() => result.current.page.updateField("name", "Storm at sea"));
    act(() => result.current.bgm.updateBgmRowTag(0, "typed"));
    await act(async () => rename.resolve(answer({ name: "Storm" })));

    expect(result.current.page.currentBackgroundName).toBe("Storm");
    expect(result.current.page.currentDraft.name).toBe("Storm at sea");
    expect(result.current.page.nameDirty).toBe(true);
    await waitForAutosave();
    expect(stored.name).toBe("Storm");
    expect(trackTags(stored)).toEqual(["typed", "low"]);
  });

  it("stays when a new group is created", async () => {
    const create = deferred<Background>();
    const result = await openRain();
    act(() => result.current.page.startCreatingBackground());
    act(() => result.current.page.updateField("name", " Snow "));
    repository.saveBackground.mockReturnValueOnce(create.promise);
    act(() => result.current.page.saveDraft());
    await waitFor(() => expect(repository.saveBackground).toHaveBeenCalledTimes(1));
    act(() => result.current.page.updateField("bg_tags", "typed"));
    const sent = repository.saveBackground.mock.calls[0][0] as Background;
    await act(async () => create.resolve(answer({ ...sent, id: "id-snow" })));

    expect(result.current.page.currentBackgroundName).toBe("Snow");
    expect(result.current.page.currentDraft).toMatchObject({ bg_tags: "typed", id: "id-snow", name: "Snow" });
    await waitForAutosave();
    expect(stored).toMatchObject({ bg_tags: "typed", id: "id-snow" });
  });
});

it("sends batch tags after a save of the group that is still running", async () => {
  const running = deferred<void>();
  const result = await openRain();
  repository.saveBackground.mockImplementationOnce(async (background: Background) => {
    await running.promise;
    return answer(background);
  });
  act(() => result.current.bgm.updateBgmRowTag(0, "typed"));
  await waitForAutosave();
  expect(repository.saveBackground).toHaveBeenCalledTimes(1);
  act(() => result.current.page.saveBulkTags("bg_tags", "场景 1：harbour\n场景 2：pier\n"));
  await waitForAutosave();
  expect(repository.saveBackground).toHaveBeenCalledTimes(1);

  await act(async () => running.resolve());
  await waitFor(() => expect(imageTags(stored)).toEqual(["harbour", "pier"]));
  expect(trackTags(stored)).toEqual(["typed", "low"]);
  await waitForAutosave();
  expect(repository.saveBackground).toHaveBeenCalledTimes(2);
});

it.each(["rename", "delete"])("sends a %s after a save of batch tags that is still running", async (action) => {
  const running = deferred<void>();
  const result = await openRain();
  repository.saveBackground.mockImplementationOnce(async (background: Background) => {
    await running.promise;
    return answer(background);
  });
  act(() => result.current.page.updateField("name", "Storm"));
  act(() => result.current.page.saveBulkTags("bg_tags", "场景 1：harbour\n场景 2：pier\n"));
  await waitFor(() => expect(repository.saveBackground).toHaveBeenCalledTimes(1));
  const isDelete = action === "delete";
  act(() =>
    isDelete ? result.current.page.requestDeleteBackground() : result.current.page.confirmIdentityField("name"),
  );
  if (isDelete) act(() => result.current.page.confirmDeleteBackground());
  await waitForAutosave();
  expect(repository.deleteBackground).not.toHaveBeenCalled();
  expect(repository.saveBackground).toHaveBeenCalledTimes(1);

  await act(async () => running.resolve());
  if (isDelete) {
    await waitFor(() => expect(repository.deleteBackground).toHaveBeenCalledWith("Rain"));
  } else {
    await waitFor(() => expect(stored.name).toBe("Storm"));
    expect(imageTags(stored)).toEqual(["harbour", "pier"]);
  }
});
