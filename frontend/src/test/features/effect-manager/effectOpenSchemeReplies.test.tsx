import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Effect } from "../../../entities/config/types";
import { useEffectAmbientController } from "../../../features/effect-manager/controllers/useEffectAmbientController";
import { useEffectAudioController } from "../../../features/effect-manager/controllers/useEffectAudioController";
import { useEffectImagesController } from "../../../features/effect-manager/controllers/useEffectImagesController";
import { useEffectPageController } from "../../../features/effect-manager/controllers/useEffectPageController";
import { tagContents } from "../../../shared/assets/assetText";
import { I18nProvider } from "../../../shared/i18n";
import { ToastProvider } from "../../../shared/ui";
import { deferred } from "./effectPhonePage";

const repository = vi.hoisted(() => ({
  deleteEffectAmbient: vi.fn(),
  deleteEffectAudio: vi.fn(),
  deleteEffectImage: vi.fn(),
  listEffects: vi.fn(),
  saveEffect: vi.fn(),
  uploadEffectAmbient: vi.fn(),
  uploadEffectAudio: vi.fn(),
  uploadEffectImages: vi.fn(),
}));

vi.mock("../../../entities/effect/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/effect/repository")>()),
  ...repository,
}));

const rain: Effect = {
  ambient_audio_list: ["", ""],
  ambient_layers: ["back", "back"],
  ambient_list: ["D:/fog-1.png", "D:/fog-2.png"],
  ambient_tags: "环境 1：fog\n环境 2：mist\n",
  audio_list: ["D:/rain-1.wav", "D:/rain-2.wav"],
  audio_tags: "特效 1：drops\n特效 2：thunder\n",
  color: "#123456",
  id: "id-rain",
  image_audio_list: ["", ""],
  image_list: ["D:/rain-1.png", "D:/rain-2.png"],
  image_tags: "图片 1：cloud\n图片 2：puddle\n",
  name: "Rain",
  prompt_text: "",
};

/** What the server holds. */
let stored: Effect;

/** The reply of a job: what the server holds by then, with the changes of the job. */
function answer(changes: Partial<Effect>) {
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
      const page = useEffectPageController();
      return {
        ambient: useEffectAmbientController(page),
        audio: useEffectAudioController(page),
        images: useEffectImagesController(page),
        page,
      };
    },
    { wrapper },
  );
  await waitFor(() => expect(result.current.page.draft.name).toBe("Rain"));
  return result;
}

const waitForAutosave = () => act(() => new Promise((resolve) => setTimeout(resolve, 750)));
const rowsOf = (tags: string) => tagContents(tags, tags.trim().split("\n").length);

beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
  stored = structuredClone(rain);
  repository.listEffects.mockImplementation(async () => [structuredClone(stored)]);
  repository.saveEffect.mockImplementation(async (effect: Effect) => answer(effect));
});

afterEach(cleanup);

describe("text that is typed in the open effect scheme while its own work runs", () => {
  it("stays when uploaded files arrive", async () => {
    const uploads = [deferred<Effect>(), deferred<Effect>(), deferred<Effect>()];
    repository.uploadEffectImages.mockReturnValue(uploads[0].promise);
    repository.uploadEffectAudio.mockReturnValue(uploads[1].promise);
    repository.uploadEffectAmbient.mockReturnValue(uploads[2].promise);
    const result = await openRain();
    act(() => result.current.images.uploadImages(["D:/new.png"]));
    act(() => result.current.audio.uploadAudio(["D:/new.wav"]));
    act(() => result.current.ambient.uploadAmbient(["D:/new.gif"]));
    await waitFor(() => expect(repository.uploadEffectAmbient).toHaveBeenCalled());
    act(() => result.current.images.updateImageRowTag(0, "typed picture"));
    act(() => result.current.audio.updateAudioRowTag(1, "typed sound"));
    act(() => result.current.ambient.updateAmbientRowTag(1, "typed fog"));

    await act(async () => {
      uploads[0].resolve(
        answer({ image_list: [...rain.image_list, "D:/new.png"], image_tags: `${rain.image_tags}图片 3：\n` }),
      );
      uploads[1].resolve(
        answer({ audio_list: [...rain.audio_list, "D:/new.wav"], audio_tags: `${rain.audio_tags}特效 3：\n` }),
      );
      uploads[2].resolve(
        answer({ ambient_list: [...rain.ambient_list, "D:/new.gif"], ambient_tags: `${rain.ambient_tags}环境 3：\n` }),
      );
    });
    expect(result.current.images.imageRowTags).toEqual(["typed picture", "puddle", ""]);
    expect(result.current.audio.audioRowTags).toEqual(["drops", "typed sound", ""]);
    expect(result.current.ambient.ambientRowTags).toEqual(["fog", "typed fog", ""]);

    await waitForAutosave();
    expect(rowsOf(stored.image_tags)).toEqual(["typed picture", "puddle", ""]);
    expect(rowsOf(stored.audio_tags)).toEqual(["drops", "typed sound", ""]);
  });

  it("stays when files are deleted", async () => {
    repository.deleteEffectImage.mockImplementation(async () =>
      answer({ image_list: rain.image_list.slice(1), image_tags: "图片 1：puddle\n" }),
    );
    repository.deleteEffectAudio.mockImplementation(async () =>
      answer({ audio_list: rain.audio_list.slice(1), audio_tags: "特效 1：thunder\n" }),
    );
    repository.deleteEffectAmbient.mockImplementation(async () =>
      answer({ ambient_list: rain.ambient_list.slice(1), ambient_tags: "环境 1：mist\n" }),
    );
    const result = await openRain();
    act(() => result.current.images.updateImageRowTag(1, "typed picture"));
    act(() => result.current.audio.updateAudioRowTag(1, "typed sound"));
    act(() => result.current.ambient.updateAmbientRowTag(1, "typed fog"));
    act(() => result.current.audio.toggleAudioSelection(0, true));
    act(() => result.current.audio.requestDeleteSelectedAudio());
    act(() => {
      result.current.images.deleteImage(0);
      result.current.audio.confirmPendingAudioDelete();
      result.current.ambient.deleteAmbient(0);
    });
    await waitFor(() => expect(result.current.ambient.ambientRowTags).toEqual(["typed fog"]));
    expect(result.current.images.imageRowTags).toEqual(["typed picture"]);
    expect(result.current.audio.audioRowTags).toEqual(["typed sound"]);

    await waitForAutosave();
    expect(rowsOf(stored.image_tags)).toEqual(["typed picture"]);
    expect(rowsOf(stored.audio_tags)).toEqual(["typed sound"]);
  });

  it("stays when a rename ends, also in the name", async () => {
    const rename = deferred<Effect>();
    const result = await openRain();
    act(() => result.current.page.updateField("name", "Storm"));
    repository.saveEffect.mockReturnValueOnce(rename.promise);
    act(() => result.current.page.confirmIdentityName());
    await waitFor(() => expect(repository.saveEffect).toHaveBeenCalledTimes(1));
    act(() => result.current.page.updateField("name", "Storm at sea"));
    act(() => result.current.page.updateField("color", "#00ff00"));
    await act(async () => rename.resolve(answer({ name: "Storm" })));

    expect(result.current.page.currentEffectName).toBe("Storm");
    expect(result.current.page.draft.name).toBe("Storm at sea");
    expect(result.current.page.nameDirty).toBe(true);
    await waitForAutosave();
    expect(stored).toMatchObject({ color: "#00ff00", name: "Storm" });
  });

  it("stays when a new scheme is created", async () => {
    const create = deferred<Effect>();
    const result = await openRain();
    act(() => result.current.page.startCreatingEffect());
    act(() => result.current.page.updateField("name", " Snow "));
    act(() => result.current.page.updateField("color", ""));
    repository.saveEffect.mockReturnValueOnce(create.promise);
    act(() => result.current.page.saveDraft());
    await waitFor(() => expect(repository.saveEffect).toHaveBeenCalledTimes(1));
    act(() => result.current.page.updateField("prompt_text", "typed"));
    const sent = repository.saveEffect.mock.calls[0][0] as Effect;
    await act(async () => create.resolve(answer({ ...sent, id: "id-snow" })));

    expect(result.current.page.currentEffectName).toBe("Snow");
    expect(result.current.page.draft).toMatchObject({ color: "#5b8def", name: "Snow", prompt_text: "typed" });
    await waitForAutosave();
    expect(stored).toMatchObject({ id: "id-snow", prompt_text: "typed" });
  });
});
