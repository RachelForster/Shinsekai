import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EffectManagerPage } from "../../../features/effect-manager/EffectManagerPage";
import type { Effect } from "../../../entities/config/types";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { ToastProvider } from "../../../shared/ui";

const pickerState = vi.hoisted(() => ({ paths: [] as string[] }));
const mockListEffects = vi.fn();
const mockSaveEffect = vi.fn();
const mockDeleteEffect = vi.fn();
const mockDeleteEffectAudio = vi.fn();
const mockDeleteEffectImage = vi.fn();
const mockDeleteAllEffectAudio = vi.fn();
const mockExportEffect = vi.fn();
const mockImportEffects = vi.fn();
const mockSaveEffectAudioTags = vi.fn();
const mockSaveEffectImageTags = vi.fn();
const mockUploadEffectAudio = vi.fn();
const mockUploadEffectImages = vi.fn();
const mockUploadEffectImageAudio = vi.fn();
const mockOpenExternal = vi.fn();

vi.mock("../../../shared/ui", async () => {
  const actual = await vi.importActual<typeof import("../../../shared/ui")>("../../../shared/ui");
  return {
    ...actual,
    PathPickerDialog({
      multiple,
      onClose,
      onSelect,
      onSelectMany,
      open,
      title,
    }: ComponentProps<typeof actual.PathPickerDialog>) {
      if (!open) {
        return null;
      }
      const paths = pickerState.paths.length ? pickerState.paths : ["D:/mock/selected.wav"];
      return (
        <div aria-label={title} role="dialog">
          <button
            onClick={() => {
              if (multiple && onSelectMany) {
                onSelectMany(paths);
              } else {
                onSelect(paths[0]);
              }
              onClose();
            }}
            type="button"
          >
            Choose mocked paths
          </button>
          <button onClick={onClose} type="button">
            Cancel picker
          </button>
        </div>
      );
    },
  };
});

vi.mock("../../../entities/files/repository", () => ({
  fileUrl: (path: string) => `asset://${path}`,
  openAssetFolder: vi.fn(),
  openExternal: (url: string) => mockOpenExternal(url),
}));

vi.mock("../../../entities/effect/repository", () => ({
  deleteAllEffectAudio: (name: string) => mockDeleteAllEffectAudio(name),
  deleteEffect: (name: string) => mockDeleteEffect(name),
  deleteEffectAmbient: vi.fn(),
  deleteEffectAudio: (name: string, index: number) => mockDeleteEffectAudio(name, index),
  deleteEffectImage: (name: string, index: number) => mockDeleteEffectImage(name, index),
  effectsQueryKey: ["effects"],
  exportEffect: (name: string) => mockExportEffect(name),
  importEffects: (paths: string[]) => mockImportEffects(paths),
  listEffects: () => mockListEffects(),
  saveEffect: (effect: Effect, originalName?: string) => mockSaveEffect(effect, originalName),
  saveEffectAmbientLayers: vi.fn(),
  saveEffectAmbientTags: vi.fn(),
  saveEffectAudioTags: (input: { audioTags: string; name: string }) => mockSaveEffectAudioTags(input),
  saveEffectImageTags: (input: { imageTags: string; name: string }) => mockSaveEffectImageTags(input),
  uploadEffectAmbient: vi.fn(),
  uploadEffectAmbientAudio: vi.fn(),
  uploadEffectAudio: (input: { audioTags: string; name: string; paths: string[] }) => mockUploadEffectAudio(input),
  uploadEffectImages: (input: { imageTags: string; name: string; paths: string[] }) => mockUploadEffectImages(input),
  uploadEffectImageAudio: (input: { index: number; name: string; path: string }) => mockUploadEffectImageAudio(input),
}));

const effect: Effect = {
  audio_list: ["D:/effects/chime.wav", "D:/effects/boom.mp3"],
  audio_tags: "Effect 1: bright\nEffect 2: loud\n",
  image_list: [],
  image_tags: "",
  image_audio_list: [],
  ambient_list: [],
  ambient_tags: "",
  ambient_audio_list: [],
  ambient_layers: [],
  color: "#123456",
  name: "Spark",
  prompt_text: "",
};

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <I18nProvider language="en">
          <EffectManagerPage />
        </I18nProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("EffectManagerPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pickerState.paths = [];
    HTMLMediaElement.prototype.load = vi.fn();
    HTMLMediaElement.prototype.pause = vi.fn();
    HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
    mockListEffects.mockResolvedValue([structuredClone(effect)]);
    mockSaveEffect.mockImplementation(async (input: Effect) => input);
    mockDeleteEffect.mockResolvedValue(undefined);
    mockDeleteEffectAudio.mockImplementation(async (name: string, index: number) => ({
      ...structuredClone(effect),
      audio_list: effect.audio_list.filter((_, itemIndex) => itemIndex !== index),
      audio_tags: "Effect 1: loud\n",
      name,
    }));
    mockDeleteAllEffectAudio.mockImplementation(async (name: string) => ({
      ...structuredClone(effect),
      audio_list: [],
      audio_tags: "",
      name,
    }));
    mockDeleteEffectImage.mockImplementation(async (name: string, index: number) => ({
      ...structuredClone(effect),
      image_list: effect.image_list.filter((_, itemIndex) => itemIndex !== index),
      image_audio_list: effect.image_audio_list.filter((_, itemIndex) => itemIndex !== index),
      name,
    }));
    mockExportEffect.mockResolvedValue("D:/exports/Spark.ef");
    mockImportEffects.mockImplementation(async (paths: string[]) =>
      paths.map((path, index) => ({
        ...structuredClone(effect),
        name: index === 0 ? "Imported Spark" : `Imported ${index + 1}`,
        prompt_text: path,
      })),
    );
    mockSaveEffectAudioTags.mockImplementation(async ({ audioTags, name }) => ({
      ...structuredClone(effect),
      audio_tags: audioTags,
      name,
    }));
    mockSaveEffectImageTags.mockImplementation(async ({ imageTags, name }) => ({
      ...structuredClone(effect),
      image_tags: imageTags,
      name,
    }));
    mockUploadEffectAudio.mockImplementation(async ({ audioTags, name, paths }) => ({
      ...structuredClone(effect),
      audio_list: [...effect.audio_list, ...paths],
      audio_tags: `${audioTags}Effect 3: uploaded\n`,
      name,
    }));
    mockUploadEffectImages.mockImplementation(async ({ imageTags, name, paths }) => ({
      ...structuredClone(effect),
      image_list: paths,
      image_audio_list: paths.map(() => ""),
      image_tags: imageTags,
      name,
    }));
    mockUploadEffectImageAudio.mockImplementation(async ({ index, name, path }) => {
      const imageAudio = [...effect.image_audio_list];
      imageAudio[index] = path;
      return { ...structuredClone(effect), image_audio_list: imageAudio, name };
    });
  });

  it("auto-saves color edits, confirms inline scheme rename, exports, and opens community resources", async () => {
    renderPage();

    expect(await screen.findByDisplayValue("Spark")).toBeInTheDocument();
    const nameInput = screen.getByLabelText("Scheme name");
    fireEvent.change(nameInput, { target: { value: "Flash" } });
    fireEvent.change(screen.getAllByDisplayValue("#123456")[0], { target: { value: "#abcdef" } });

    // Color auto-saves under committed "Spark" before rename is confirmed
    await waitFor(
      () =>
        expect(mockSaveEffect).toHaveBeenCalledWith(
          expect.objectContaining({
            color: "#abcdef",
            name: "Spark",
          }),
          "Spark",
        ),
      { timeout: 2500 },
    );

    // Explicit inline Confirm commits the rename to "Flash"
    fireEvent.click(screen.getByRole("button", { name: "Confirm: Scheme name" }));
    await waitFor(() =>
      expect(mockSaveEffect).toHaveBeenCalledWith(
        expect.objectContaining({
          color: "#abcdef",
          name: "Flash",
        }),
        "Spark",
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(mockExportEffect).toHaveBeenCalledWith("Flash"));

    fireEvent.click(screen.getByRole("button", { name: "Download Effects" }));
    expect(mockOpenExternal).toHaveBeenCalledWith("https://shinsekai.end0rph1n.icu/resources");
  });

  it("enters two-stage creation mode when New is clicked and supports Cancel and Create", async () => {
    renderPage();

    expect(await screen.findByDisplayValue("Spark")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    expect(mockSaveEffect).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Scheme name")).toHaveValue("");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByLabelText("Scheme name")).toHaveValue("Spark"));

    fireEvent.click(screen.getByRole("button", { name: "New" }));
    fireEvent.change(screen.getByLabelText("Scheme name"), { target: { value: "Flash Copy" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() =>
      expect(mockSaveEffect).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Flash Copy",
        }),
        undefined,
      ),
    );
  });

  it("blocks invalid unsaved effect actions before calling repositories", async () => {
    mockListEffects.mockResolvedValue([]);
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText("Validation failed")).toBeInTheDocument();
    expect(screen.getByText("Effect scheme name is required.")).toBeInTheDocument();
    expect(mockSaveEffect).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(screen.getAllByText("Export").length).toBeGreaterThan(1));
    expect(mockExportEffect).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Delete failed")).toBeInTheDocument();
    expect(screen.getByText("Failed to delete.")).toBeInTheDocument();
    expect(mockDeleteEffect).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Upload Audio" }));
    await waitFor(() => expect(screen.getAllByText("Upload Audio").length).toBeGreaterThan(1));
    expect(mockUploadEffectAudio).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save prompts" }));
    await waitFor(() => expect(screen.getAllByText("Save prompts").length).toBeGreaterThan(1));
    expect(mockSaveEffectAudioTags).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Clear all audio" }));
    await waitFor(() => expect(screen.getAllByText("Clear all audio").length).toBeGreaterThan(1));
    expect(mockDeleteAllEffectAudio).not.toHaveBeenCalled();
  });

  it("places upload before save prompts at the far right of the effect audio header", async () => {
    renderPage();

    expect(await screen.findByDisplayValue("Spark")).toBeInTheDocument();
    const audioActions = screen.getByRole("button", { name: "Upload Audio" }).closest(".section__actions");
    expect(audioActions).not.toBeNull();
    expect(Array.from(audioActions!.querySelectorAll("button")).map((button) => button.textContent?.trim())).toEqual([
      "Delete selected audio",
      "Clear all audio",
      "Upload Audio",
      "Save prompts",
    ]);
  });

  it("auto-saves a new effect before uploading audio", async () => {
    mockListEffects.mockResolvedValue([]);
    mockSaveEffect.mockImplementation(async (input: Effect) => input);
    renderPage();

    fireEvent.change(screen.getByLabelText("Scheme name"), { target: { value: "Pulse" } });
    pickerState.paths = ["D:/effects/pulse.wav"];
    fireEvent.click(screen.getByRole("button", { name: "Upload Audio" }));

    await waitFor(() =>
      expect(mockSaveEffect).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Pulse",
        }),
        undefined,
      ),
    );
    fireEvent.click(
      within(await screen.findByRole("dialog", { name: "Upload Audio" })).getByText("Choose mocked paths"),
    );

    await waitFor(() =>
      expect(mockUploadEffectAudio).toHaveBeenCalledWith({
        audioTags: "",
        name: "Pulse",
        paths: ["D:/effects/pulse.wav"],
      }),
    );
  });

  it("imports packages and uploads audio through the path picker", async () => {
    renderPage();

    expect(await screen.findByDisplayValue("Spark")).toBeInTheDocument();
    pickerState.paths = ["D:/packs/spark.ef", "D:/packs/extra.ef"];
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Import" })).getByText("Choose mocked paths"));

    await waitFor(() => expect(mockImportEffects).toHaveBeenCalledWith(["D:/packs/spark.ef", "D:/packs/extra.ef"]));

    pickerState.paths = ["D:/effects/new-hit.wav"];
    fireEvent.click(screen.getByRole("button", { name: "Upload Audio" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Upload Audio" })).getByText("Choose mocked paths"));

    await waitFor(() =>
      expect(mockUploadEffectAudio).toHaveBeenCalledWith({
        audioTags: "Effect 1: bright\nEffect 2: loud\n",
        name: "Imported 2",
        paths: ["D:/effects/new-hit.wav"],
      }),
    );
    expect(await screen.findByText("new-hit.wav")).toBeInTheDocument();
  });

  it("uploads an image effect through the image picker", async () => {
    pickerState.paths = ["D:/effects/key.png"];
    renderPage();
    await screen.findByDisplayValue("Spark");

    fireEvent.click(screen.getByRole("button", { name: "Upload Image" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Upload Image" })).getByText("Choose mocked paths"));

    await waitFor(() =>
      expect(mockUploadEffectImages).toHaveBeenCalledWith({
        imageTags: "",
        name: "Spark",
        paths: ["D:/effects/key.png"],
      }),
    );
    expect(await screen.findByText("key.png")).toBeInTheDocument();

    pickerState.paths = ["D:/effects/knife.wav"];
    fireEvent.click(screen.getByRole("button", { name: "Insert audio" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Insert audio" })).getByText("Choose mocked paths"));

    await waitFor(() =>
      expect(mockUploadEffectImageAudio).toHaveBeenCalledWith({
        index: 0,
        name: "Spark",
        path: "D:/effects/knife.wav",
      }),
    );
  });

  it.each(["upload", "save tags", "delete", "attach audio"] as const)(
    "shows an error when image %s fails and preserves the draft",
    async (operation) => {
      mockListEffects.mockResolvedValue([
        {
          ...structuredClone(effect),
          image_list: ["D:/effects/key.png"],
          image_tags: "Image 1: key\n",
          image_audio_list: [""],
        },
      ]);
      const mutation = {
        upload: mockUploadEffectImages,
        "save tags": mockSaveEffectImageTags,
        delete: mockDeleteEffectImage,
        "attach audio": mockUploadEffectImageAudio,
      }[operation];
      mutation.mockRejectedValueOnce(new Error("Image operation failed"));
      renderPage();
      await screen.findByText("key.png");
      if (operation === "upload" || operation === "attach audio") {
        const title = operation === "upload" ? "Upload Image" : "Insert audio";
        fireEvent.click(screen.getByRole("button", { name: title }));
        fireEvent.click(within(screen.getByRole("dialog", { name: title })).getByText("Choose mocked paths"));
      } else {
        const row = screen.getByAltText("key").closest(".effect-image-row") as HTMLElement;
        fireEvent.click(
          within(row).getByRole("button", { name: operation === "delete" ? "Delete" : "Save image prompts" }),
        );
      }
      expect(await screen.findByText("Image operation failed")).toBeInTheDocument();
      expect(mutation).toHaveBeenCalledTimes(1);
      expect(screen.getByText("key.png")).toBeInTheDocument();
      expect(screen.getByDisplayValue("key")).toBeInTheDocument();
    },
  );

  it("preserves blank image tag rows when editing and saving", async () => {
    mockListEffects.mockResolvedValue([
      {
        ...structuredClone(effect),
        image_list: ["first.png", "second.png", "third.png"],
        image_tags: "Image 1: first\n\nImage 3: third\n",
        image_audio_list: [],
      },
    ]);
    renderPage();
    await screen.findByText("third.png");
    const first = screen.getByAltText("first").closest(".effect-image-row") as HTMLElement;
    const second = screen.getByAltText("second.png").closest(".effect-image-row") as HTMLElement;
    const third = screen.getByAltText("third").closest(".effect-image-row") as HTMLElement;
    expect(within(second).getByRole("textbox")).toHaveValue("");
    expect(within(third).getByRole("textbox")).toHaveValue("third");
    fireEvent.change(within(first).getByRole("textbox"), { target: { value: "edited" } });
    fireEvent.click(within(first).getByRole("button", { name: "Save image prompts" }));
    await waitFor(() =>
      expect(mockSaveEffectImageTags).toHaveBeenCalledWith({
        name: "Spark",
        imageTags: "图片 1：edited\n图片 2：\n图片 3：third\n",
      }),
    );
  });

  it("attaches one audio file to all selected image effects", async () => {
    mockListEffects.mockResolvedValue([
      {
        ...structuredClone(effect),
        image_audio_list: ["", "", ""],
        image_list: ["D:/effects/document.png", "D:/effects/book.png", "D:/effects/note.png"],
        image_tags: "图片 1：获得文档\n图片 2：获得书籍\n图片 3：获得笔记\n",
      },
    ]);
    pickerState.paths = ["D:/effects/paper.wav"];
    renderPage();

    expect(await screen.findByText("document.png")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Select all images"));
    fireEvent.click(screen.getByRole("button", { name: "Insert audio in batch" }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Insert audio in batch" })).getByText("Choose mocked paths"),
    );

    await waitFor(() => expect(mockUploadEffectImageAudio).toHaveBeenCalledTimes(3));
    expect(mockUploadEffectImageAudio).toHaveBeenNthCalledWith(1, {
      index: 0,
      name: "Spark",
      path: "D:/effects/paper.wav",
    });
    expect(mockUploadEffectImageAudio).toHaveBeenNthCalledWith(2, {
      index: 1,
      name: "Spark",
      path: "D:/effects/paper.wav",
    });
    expect(mockUploadEffectImageAudio).toHaveBeenNthCalledWith(3, {
      index: 2,
      name: "Spark",
      path: "D:/effects/paper.wav",
    });
  });

  it("saves audio prompts and confirms selected and bulk audio deletion", async () => {
    renderPage();

    expect(await screen.findByDisplayValue("bright")).toBeInTheDocument();
    fireEvent.change(screen.getByDisplayValue("bright"), { target: { value: "sharp" } });
    fireEvent.click(screen.getByRole("button", { name: "Save prompts" }));

    await waitFor(() =>
      expect(mockSaveEffectAudioTags).toHaveBeenCalledWith({
        audioTags: "特效 1：sharp\n特效 2：loud\n",
        name: "Spark",
      }),
    );

    fireEvent.click(screen.getByLabelText("Select audio #1"));
    fireEvent.click(screen.getByRole("button", { name: "Delete selected audio" }));
    let dialog = screen.getByRole("dialog", { name: "Delete selected audio" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(mockDeleteEffectAudio).toHaveBeenCalledWith("Spark", 0));
    expect(screen.queryByText("chime.wav")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear all audio" }));
    dialog = screen.getByRole("dialog", { name: "Clear all audio" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(mockDeleteAllEffectAudio).toHaveBeenCalledWith("Spark"));
    expect(await screen.findByText(/No audio files yet/)).toBeInTheDocument();
  });

  it("surfaces failures from effect operations", async () => {
    mockSaveEffect.mockRejectedValueOnce(new Error("save boom"));
    mockExportEffect.mockRejectedValueOnce(new Error("export boom"));
    mockImportEffects.mockRejectedValueOnce(new Error("import boom"));
    mockUploadEffectAudio.mockRejectedValueOnce(new Error("upload boom"));
    mockSaveEffectAudioTags.mockRejectedValueOnce(new Error("tags boom"));
    mockDeleteAllEffectAudio.mockRejectedValueOnce(new Error("clear boom"));
    mockDeleteEffect.mockRejectedValueOnce(new Error("delete boom"));
    renderPage();

    expect(await screen.findByDisplayValue("Spark")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Scheme name"), { target: { value: "Spark Renamed" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm: Scheme name" }));
    expect(await screen.findByText("save boom")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(await screen.findByText("export boom")).toBeInTheDocument();

    pickerState.paths = ["D:/packs/broken.ef"];
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Import" })).getByText("Choose mocked paths"));
    expect(await screen.findByText("import boom")).toBeInTheDocument();

    pickerState.paths = ["D:/effects/broken.wav"];
    fireEvent.click(screen.getByRole("button", { name: "Upload Audio" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Upload Audio" })).getByText("Choose mocked paths"));
    expect(await screen.findByText("upload boom")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save prompts" }));
    expect(await screen.findByText("tags boom")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear all audio" }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Clear all audio" })).getByRole("button", { name: "Delete" }),
    );
    expect(await screen.findByText("clear boom")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Delete effect scheme" })).getByRole("button", { name: "Delete" }),
    );
    expect(await screen.findByText("delete boom")).toBeInTheDocument();
  });

  it("preserves newly attached image audio during pending auto-save and cancels auto-save on scheme delete", async () => {
    const initialEffect: Effect = {
      ...structuredClone(effect),
      id: "eff-spark",
      image_list: ["D:/effects/key.png"],
      image_tags: "图片 1：key\n",
      image_audio_list: [""],
    };
    let catalogEffect = structuredClone(initialEffect);
    mockListEffects.mockImplementation(async () => [structuredClone(catalogEffect)]);
    mockUploadEffectImageAudio.mockImplementation(async ({ path }: { index: number; name: string; path: string }) => {
      catalogEffect = { ...catalogEffect, image_audio_list: [path] };
      return structuredClone(catalogEffect);
    });
    mockSaveEffect.mockImplementation(async (saved: Effect) => {
      catalogEffect = structuredClone(saved);
      return structuredClone(catalogEffect);
    });

    renderPage();
    await screen.findByText("key.png");

    // 1. Edit color (arms 600ms auto-save), then attach image audio before 600ms fires -> auto-save must carry latest image_audio_list!
    fireEvent.change(screen.getAllByDisplayValue("#123456")[0], { target: { value: "#abcdef" } });
    pickerState.paths = ["D:/effects/key-sfx.wav"];
    fireEvent.click(screen.getByRole("button", { name: "Insert audio" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Insert audio" })).getByText("Choose mocked paths"));
    await waitFor(() => expect(mockUploadEffectImageAudio).toHaveBeenCalledTimes(1));

    await waitFor(
      () =>
        expect(mockSaveEffect).toHaveBeenCalledWith(
          expect.objectContaining({
            color: "#abcdef",
            id: "eff-spark",
            image_audio_list: ["D:/effects/key-sfx.wav"],
            name: "Spark",
          }),
          "Spark",
        ),
      { timeout: 2500 },
    );

    // 2. Edit color again then immediately delete scheme -> pending auto-save is cancelled!
    mockSaveEffect.mockClear();
    fireEvent.change(screen.getAllByDisplayValue("#abcdef")[0], { target: { value: "#654321" } });
    const infoSection = document.getElementById("effect-info") as HTMLElement;
    fireEvent.click(within(infoSection).getByRole("button", { name: "Delete" }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Delete effect scheme" })).getByRole("button", { name: "Delete" }),
    );
    await waitFor(() => expect(mockDeleteEffect).toHaveBeenCalledWith("Spark"));
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(mockSaveEffect).not.toHaveBeenCalled();
  });

  it("cancels a due debounce timer synchronously when deleting an image so pre-delete tags are not saved", async () => {
    const twoImageEffect: Effect = {
      ...structuredClone(effect),
      id: "eff-spark",
      image_list: ["D:/effects/first.png", "D:/effects/second.png"],
      image_tags: "Image 1: first\nImage 2: second\n",
      image_audio_list: ["", ""],
    };
    let catalogEffect = structuredClone(twoImageEffect);
    mockListEffects.mockImplementation(async () => [structuredClone(catalogEffect)]);

    let resolveDelete!: (value: Effect) => void;
    mockDeleteEffectImage.mockImplementationOnce(
      () =>
        new Promise<Effect>((resolve) => {
          resolveDelete = (next) => {
            catalogEffect = structuredClone(next);
            resolve(structuredClone(catalogEffect));
          };
        }),
    );

    renderPage();
    await screen.findByText("first.png");
    const firstRow = screen.getByText("first.png").closest(".effect-image-row") as HTMLElement;

    try {
      vi.useFakeTimers();

      fireEvent.change(within(firstRow).getByRole("textbox"), { target: { value: "edited first" } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(590);
      });
      expect(mockSaveEffect).not.toHaveBeenCalled();

      fireEvent.click(within(firstRow).getByRole("button", { name: "Delete" }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(mockSaveEffect).not.toHaveBeenCalled();
      expect(mockDeleteEffectImage).toHaveBeenCalledWith("Spark", 0);

      await act(async () => {
        resolveDelete({
          ...structuredClone(twoImageEffect),
          image_list: ["D:/effects/second.png"],
          image_tags: "Image 1: second\n",
          image_audio_list: [""],
        });
        await Promise.resolve();
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });

      expect(mockSaveEffect).not.toHaveBeenCalled();
      expect(screen.queryByText("first.png")).not.toBeInTheDocument();
      expect(screen.getByDisplayValue("second")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("serializes image deletion after an already in-flight autosave settles", async () => {
    const twoImageEffect: Effect = {
      ...structuredClone(effect),
      id: "eff-spark",
      image_list: ["D:/effects/first.png", "D:/effects/second.png"],
      image_tags: "Image 1: first\nImage 2: second\n",
      image_audio_list: ["", ""],
    };
    let catalogEffect = structuredClone(twoImageEffect);
    mockListEffects.mockImplementation(async () => [structuredClone(catalogEffect)]);

    let resolveSave!: (value: Effect) => void;
    mockSaveEffect.mockImplementationOnce(
      (saved: Effect) =>
        new Promise<Effect>((resolve) => {
          resolveSave = (next) => {
            catalogEffect = structuredClone(next ?? saved);
            resolve(structuredClone(catalogEffect));
          };
        }),
    );
    mockDeleteEffectImage.mockImplementationOnce(async () => {
      catalogEffect = {
        ...structuredClone(catalogEffect),
        image_list: ["D:/effects/second.png"],
        image_tags: "Image 1: second\n",
        image_audio_list: [""],
      };
      return structuredClone(catalogEffect);
    });

    renderPage();
    await screen.findByText("first.png");
    const firstRow = screen.getByText("first.png").closest(".effect-image-row") as HTMLElement;

    try {
      vi.useFakeTimers();

      fireEvent.change(within(firstRow).getByRole("textbox"), { target: { value: "edited first" } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });
      expect(mockSaveEffect).toHaveBeenCalledTimes(1);

      fireEvent.click(within(firstRow).getByRole("button", { name: "Delete" }));
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(mockDeleteEffectImage).not.toHaveBeenCalled();

      await act(async () => {
        resolveSave({
          ...structuredClone(twoImageEffect),
          image_tags: "Image 1: edited first\nImage 2: second\n",
        });
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(mockDeleteEffectImage).toHaveBeenCalledWith("Spark", 0);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(mockSaveEffect).toHaveBeenCalledTimes(1);
      expect(screen.queryByText("first.png")).not.toBeInTheDocument();
      expect(screen.getByDisplayValue("second")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
