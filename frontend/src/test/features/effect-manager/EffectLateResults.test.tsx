import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Effect } from "../../../entities/config/types";
import {
  colorInput,
  createButton,
  deferred,
  deleteOpenScheme,
  goBack,
  nameInput,
  openAddSheet,
  openScheme,
  renderPage,
  scheme,
  view,
} from "./effectPhonePage";

const repository = vi.hoisted(() => ({
  deleteAllEffectAudio: vi.fn(),
  deleteEffect: vi.fn(),
  deleteEffectAmbient: vi.fn(),
  deleteEffectAudio: vi.fn(),
  deleteEffectImage: vi.fn(),
  exportEffect: vi.fn(),
  importEffects: vi.fn(),
  listEffects: vi.fn(),
  listSlots: vi.fn(),
  saveEffect: vi.fn(),
  saveEffectAmbientLayers: vi.fn(),
  saveEffectAmbientTags: vi.fn(),
  saveEffectAudioTags: vi.fn(),
  saveEffectImageTags: vi.fn(),
  uploadEffectAmbient: vi.fn(),
  uploadEffectAmbientAudio: vi.fn(),
  uploadEffectAudio: vi.fn(),
  uploadEffectImageAudio: vi.fn(),
  uploadEffectImages: vi.fn(),
}));

vi.mock("../../../shared/ui", async () => {
  const actual = await vi.importActual<typeof import("../../../shared/ui")>("../../../shared/ui");
  return {
    ...actual,
    PathPickerDialog: ({ onClose, onSelect, onSelectMany, open }: ComponentProps<typeof actual.PathPickerDialog>) =>
      open ? (
        <button
          onClick={() => {
            if (onSelectMany) onSelectMany(["D:/packs/picked"]);
            else onSelect("D:/packs/picked");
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
  fileUrl: (path: string) => `asset://${path}`,
  openExternal: vi.fn(),
}));

vi.mock("../../../entities/effect/repository", () => ({
  ...repository,
  effectsQueryKey: ["effects"],
  listEffects: () => repository.listEffects(),
}));

vi.mock("../../../entities/plugin/repository", async () => ({
  ...(await vi.importActual<object>("../../../entities/plugin/repository")),
  listPluginSlotContributions: () => repository.listSlots(),
}));

function fullScheme(name: string): Effect {
  return {
    ...scheme(name),
    ambient_audio_list: [""],
    ambient_layers: ["back"],
    ambient_list: [`D:/${name}-fog.png`],
    ambient_tags: `Ambient 1: ${name} fog`,
    audio_tags: `Audio 1: ${name} sound`,
    image_audio_list: [""],
    image_list: [`D:/${name}-1.png`],
    image_tags: `Image 1: ${name} picture`,
  };
}

/** What the server holds: a refresh of the list gives this back. */
const stored = new Map<string, Effect>();

function store(effect: Effect) {
  stored.set(effect.name, effect);
  return effect;
}

const section = (id: string) => within(document.querySelector<HTMLElement>(`#${id}`)!);
const press = (id: string, name: string) => fireEvent.click(section(id).getByRole("button", { name }));
const pick = () => fireEvent.click(screen.getByRole("button", { name: "Pick file" }));
const savedColors = () =>
  repository.saveEffect.mock.calls.map(([effect]) => [(effect as Effect).name, (effect as Effect).color]);

/** Each action as it is tapped in the open scheme, with the call that must reach the server for it. */
const actions: Record<string, { call: unknown[]; run: () => void; server: keyof typeof repository }> = {
  "deleting a picture": {
    call: ["Rain", 0],
    run: () => press("effect-images", "Delete"),
    server: "deleteEffectImage",
  },
  "uploading pictures": {
    call: [{ imageTags: "Image 1: Rain picture", name: "Rain", paths: ["D:/packs/picked"] }],
    run: () => {
      press("effect-images", "Upload Image");
      pick();
    },
    server: "uploadEffectImages",
  },
  "saving picture prompts": {
    call: [{ imageTags: "Image 1: Rain picture", name: "Rain" }],
    run: () => press("effect-images", "Save image prompts"),
    server: "saveEffectImageTags",
  },
  "attaching a sound to a picture": {
    call: [{ index: 0, name: "Rain", path: "D:/packs/picked" }],
    run: () => {
      press("effect-images", "Insert audio");
      pick();
    },
    server: "uploadEffectImageAudio",
  },
  "attaching a sound to the chosen pictures": {
    call: [{ index: 0, name: "Rain", path: "D:/packs/picked" }],
    run: () => {
      fireEvent.click(section("effect-images").getByRole("checkbox", { name: "Select image #1" }));
      press("effect-images", "Insert audio in batch");
      pick();
    },
    server: "uploadEffectImageAudio",
  },
  "uploading sounds": {
    call: [{ audioTags: "Audio 1: Rain sound", name: "Rain", paths: ["D:/packs/picked"] }],
    run: () => {
      press("effect-audio", "Upload Audio");
      pick();
    },
    server: "uploadEffectAudio",
  },
  "saving sound prompts": {
    call: [{ audioTags: "Audio 1: Rain sound", name: "Rain" }],
    run: () => press("effect-audio", "Save prompts"),
    server: "saveEffectAudioTags",
  },
  "uploading ambience": {
    call: [{ ambientTags: "Ambient 1: Rain fog", name: "Rain", paths: ["D:/packs/picked"] }],
    run: () => {
      press("effect-ambient", "Upload Ambient");
      pick();
    },
    server: "uploadEffectAmbient",
  },
  "saving ambience prompts": {
    call: [{ ambientTags: "Ambient 1: Rain fog", name: "Rain" }],
    run: () => press("effect-ambient", "Save ambient prompts"),
    server: "saveEffectAmbientTags",
  },
  "saving one ambience prompt": {
    call: [{ ambientTags: "Ambient 1: Rain fog", name: "Rain" }],
    run: () => press("effect-ambient", "Save"),
    server: "saveEffectAmbientTags",
  },
  "choosing the ambience layer": {
    call: [{ layers: ["front"], name: "Rain" }],
    run: () => fireEvent.change(document.querySelector("#effect-ambient select")!, { target: { value: "front" } }),
    server: "saveEffectAmbientLayers",
  },
  "attaching a sound to ambience": {
    call: [{ index: 0, name: "Rain", path: "D:/packs/picked" }],
    run: () => {
      press("effect-ambient", "Insert audio");
      pick();
    },
    server: "uploadEffectAmbientAudio",
  },
  "deleting ambience": {
    call: ["Rain", 0],
    run: () => press("effect-ambient", "Delete"),
    server: "deleteEffectAmbient",
  },
};

describe("EffectManagerPage when work ends after another scheme was opened", () => {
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
    ["Rain", "Spark", "Zap"].forEach((name) => store(fullScheme(name)));
    repository.listEffects.mockImplementation(async () => [...stored.values()]);
    repository.saveEffect.mockImplementation(async (input: Effect) => store(input));
    repository.listSlots.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each(Object.entries(actions))("keeps %s with the scheme it was tapped in", async (_name, action) => {
    const save = deferred<Effect>();
    repository.saveEffect.mockReturnValueOnce(save.promise);
    repository[action.server].mockReturnValue(new Promise(() => undefined));
    renderPage();
    await openScheme("Rain");
    fireEvent.change(colorInput(), { target: { value: "#abcdef" } });
    await waitFor(() => expect(repository.saveEffect).toHaveBeenCalled(), { timeout: 2000 });

    action.run();
    await goBack();
    await openScheme("Spark");
    expect(repository[action.server]).not.toHaveBeenCalled();
    await act(async () => save.resolve({ ...fullScheme("Rain"), color: "#abcdef" }));

    await waitFor(() => expect(repository[action.server]).toHaveBeenCalled());
    expect(repository[action.server].mock.calls).toEqual([action.call]);
  });

  it("keeps a prompt that is typed while the prompts are being saved", async () => {
    const save = deferred<Effect>();
    repository.saveEffectImageTags.mockReturnValue(save.promise);
    renderPage();
    await openScheme("Rain");
    press("effect-images", "Save image prompts");
    await waitFor(() => expect(repository.saveEffectImageTags).toHaveBeenCalled());
    const prompt = document.querySelector<HTMLInputElement>("#effect-images .effect-image-row__controls input")!;
    fireEvent.change(prompt, { target: { value: "typed later" } });
    await act(async () => save.resolve(fullScheme("Rain")));
    expect(prompt).toHaveValue("typed later");
  });

  describe("a scheme that was left and opened again", () => {
    async function leaveAndReopenRain() {
      await goBack();
      await openScheme("Spark");
      await goBack();
      await openScheme("Rain");
    }

    const prompts = {
      ambience: [
        "effect-ambient",
        ".effect-image-row__controls input",
        "Save",
        "saveEffectAmbientTags",
        "ambient_tags",
      ],
      pictures: [
        "effect-images",
        ".effect-image-row__controls input",
        "Save image prompts",
        "saveEffectImageTags",
        "image_tags",
      ],
      sounds: ["effect-audio", ".effect-audio-list__prompt input", "Save prompts", "saveEffectAudioTags", "audio_tags"],
    } as const;

    it.each(Object.entries(prompts))(
      "keeps prompts of %s whose save had not ended",
      async (_name, [id, input, button, server, field]) => {
        const save = deferred<Effect>();
        const promptInput = () => document.querySelector<HTMLInputElement>(`#${id} ${input}`)!;
        repository[server].mockReturnValue(save.promise);
        renderPage();
        await openScheme("Rain");
        fireEvent.change(promptInput(), { target: { value: "typed" } });
        press(id, button);
        await waitFor(() => expect(repository[server]).toHaveBeenCalled());
        await leaveAndReopenRain();
        expect(promptInput()).toHaveValue("typed");
        const typed = Object.values(repository[server].mock.calls[0][0] as Record<string, string>).find((value) =>
          value.includes("typed"),
        );
        await act(async () => save.resolve(store({ ...fullScheme("Rain"), [field]: typed })));

        fireEvent.change(colorInput(), { target: { value: "#00ff00" } });
        await waitFor(() => expect(stored.get("Rain")!.color).toBe("#00ff00"), { timeout: 2000 });
        expect(stored.get("Rain")![field]).toBe(typed);
      },
    );

    it("shows an edit whose save had not ended", async () => {
      const save = deferred<Effect>();
      repository.saveEffect.mockReturnValueOnce(save.promise);
      renderPage();
      await openScheme("Rain");
      fireEvent.change(colorInput(), { target: { value: "#00ff00" } });
      await leaveAndReopenRain();
      expect(colorInput()).toHaveValue("#00ff00");
      await act(async () => save.resolve(store({ ...fullScheme("Rain"), color: "#00ff00" })));
      await act(() => new Promise((done) => setTimeout(done, 800)));
      expect(savedColors()).toEqual([["Rain", "#00ff00"]]);
    });
  });

  it("saves an edit that was made while the scheme's own upload ran, with the uploaded sound", async () => {
    const upload = deferred<Effect>();
    const audio_list = ["D:/effects/Rain.wav", "D:/packs/picked"];
    repository.uploadEffectAudio.mockReturnValue(upload.promise);
    renderPage();
    await openScheme("Rain");
    press("effect-audio", "Upload Audio");
    pick();
    await waitFor(() => expect(repository.uploadEffectAudio).toHaveBeenCalled());
    fireEvent.change(colorInput(), { target: { value: "#00ff00" } });
    await goBack();
    await openScheme("Spark");
    await act(async () => upload.resolve(store({ ...fullScheme("Rain"), audio_list, audio_tags: "Audio 1: new" })));

    await waitFor(() => expect(savedColors()).toEqual([["Rain", "#00ff00"]]));
    expect(stored.get("Rain")).toMatchObject({ audio_list, audio_tags: "Audio 1: new", color: "#00ff00" });
    expect(colorInput()).toHaveValue("#123456");
  });

  describe("saves an edit in one scheme", () => {
    /** Edits Rain while the other work runs, moves on to Zap, lets the work end and comes back. */
    async function editRainThenOpenZap(endWork: () => void) {
      await openScheme("Rain");
      fireEvent.change(colorInput(), { target: { value: "#00ff00" } });
      await goBack();
      await openScheme("Zap");
      await act(async () => endWork());
      await waitFor(() => expect(savedColors()).toContainEqual(["Rain", "#00ff00"]), { timeout: 2000 });
      await goBack();
      await openScheme("Rain");
      expect(colorInput()).toHaveValue("#00ff00");
    }

    it("while a new scheme is being created", async () => {
      const create = deferred<Effect>();
      repository.saveEffect.mockReturnValueOnce(create.promise);
      renderPage();
      await within(view()).findByRole("button", { name: /^Rain/ });
      fireEvent.click(openAddSheet().getByRole("button", { name: "New effect scheme" }));
      fireEvent.change(nameInput(), { target: { value: "Late" } });
      fireEvent.click(createButton());
      await waitFor(() => expect(repository.saveEffect).toHaveBeenCalledTimes(1));
      await goBack();
      await editRainThenOpenZap(() => create.resolve(store(fullScheme("Late"))));
    });

    it("while another scheme is being deleted", async () => {
      const remove = deferred<void>();
      repository.deleteEffect.mockReturnValue(remove.promise);
      renderPage();
      await openScheme("Spark");
      await deleteOpenScheme();
      await editRainThenOpenZap(() => {
        stored.delete("Spark");
        remove.resolve();
      });
    });

    it("while an upload runs in another scheme", async () => {
      const upload = deferred<Effect>();
      repository.uploadEffectAudio.mockReturnValue(upload.promise);
      renderPage();
      await openScheme("Spark");
      press("effect-audio", "Upload Audio");
      pick();
      await waitFor(() => expect(repository.uploadEffectAudio).toHaveBeenCalled());
      await goBack();
      await editRainThenOpenZap(() => upload.resolve(fullScheme("Spark")));
    });
  });

  it("holds back an edit in the scheme an upload runs in until the upload ends", async () => {
    const upload = deferred<Effect>();
    repository.uploadEffectAudio.mockReturnValue(upload.promise);
    renderPage();
    await openScheme("Rain");
    press("effect-audio", "Upload Audio");
    pick();
    await waitFor(() => expect(repository.uploadEffectAudio).toHaveBeenCalled());
    fireEvent.change(colorInput(), { target: { value: "#00ff00" } });
    await act(() => new Promise((done) => setTimeout(done, 800)));
    expect(repository.saveEffect).not.toHaveBeenCalled();

    const audio_list = ["D:/effects/Rain.wav", "D:/packs/picked"];
    await act(async () => upload.resolve(store({ ...fullScheme("Rain"), audio_list })));
    await waitFor(() => expect(repository.saveEffect).toHaveBeenCalled(), { timeout: 2000 });
    expect(repository.saveEffect.mock.calls[0][0]).toMatchObject({ audio_list, color: "#00ff00", name: "Rain" });
  });

  it("opens no file picker over the list when the first scheme was left before it was saved", async () => {
    const create = deferred<Effect>();
    stored.clear();
    repository.saveEffect.mockReturnValueOnce(create.promise);
    renderPage();
    await within(view()).findByRole("button", { name: "Add effects" });
    fireEvent.click(openAddSheet().getByRole("button", { name: "New effect scheme" }));
    fireEvent.change(nameInput(), { target: { value: "First" } });
    press("effect-audio", "Upload Audio");
    await waitFor(() => expect(repository.saveEffect).toHaveBeenCalled());
    await goBack();
    await act(async () => create.resolve(store(fullScheme("First"))));

    await within(view()).findByRole("button", { name: /^First/ });
    expect(screen.queryByRole("button", { name: "Pick file" })).not.toBeInTheDocument();
    await openScheme("First");
    expect(nameInput()).toHaveValue("First");
  });

  it("says above the cards that a refresh failed, and tries again", async () => {
    const client = renderPage();
    await within(view()).findByRole("button", { name: /^Rain/ });
    repository.listEffects.mockRejectedValue(new Error("link is down"));
    await act(() => client.invalidateQueries({ queryKey: ["effects"] }));

    expect(await within(view()).findByText("link is down")).toBeInTheDocument();
    expect(within(view()).getByRole("button", { name: /^Rain/ })).toBeInTheDocument();

    repository.listEffects.mockResolvedValue([fullScheme("Rain")]);
    fireEvent.click(within(view()).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(within(view()).queryByText("link is down")).not.toBeInTheDocument());
  });
});
