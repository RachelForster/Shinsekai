import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BackgroundManagerPage } from "../../../features/background-manager/BackgroundManagerPage";
import type { Background } from "../../../entities/config/types";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { ToastProvider } from "../../../shared/ui";

const pickerState = vi.hoisted(() => ({ paths: [] as string[] }));
const mockListBackgrounds = vi.fn();
const mockSaveBackground = vi.fn();
const mockDeleteAllBackgroundBgm = vi.fn();
const mockDeleteAllBackgroundImages = vi.fn();
const mockDeleteBackground = vi.fn();
const mockDeleteBackgroundBgm = vi.fn();
const mockDeleteBackgroundImage = vi.fn();
const mockExportBackground = vi.fn();
const mockImportBackgrounds = vi.fn();
const mockOpenExternal = vi.fn();
const mockSaveBackgroundImageTags = vi.fn();
const mockTranslateBackgroundFields = vi.fn();
const mockUploadBackgroundBgm = vi.fn();
const mockUploadBackgroundImages = vi.fn();

vi.mock("../../../features/knowledge-manager/KnowledgeManagerPage", () => ({
  KnowledgeManagerPage: () => <h2>Knowledge management</h2>,
}));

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
      const paths = pickerState.paths.length ? pickerState.paths : ["D:/mock/selected.png"];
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
  fileThumbnailBatch: vi.fn().mockResolvedValue({}),
  fileThumbnailUrl: (path: string) => `thumb://${path}`,
  fileUrl: (path: string) => `asset://${path}`,
  openAssetFolder: vi.fn(),
  openExternal: (url: string) => mockOpenExternal(url),
}));

vi.mock("../../../entities/background/repository", () => ({
  backgroundsQueryKey: ["backgrounds"],
  deleteAllBackgroundBgm: (name: string) => mockDeleteAllBackgroundBgm(name),
  deleteAllBackgroundImages: (name: string) => mockDeleteAllBackgroundImages(name),
  deleteBackground: (name: string) => mockDeleteBackground(name),
  deleteBackgroundBgm: (name: string, index: number) => mockDeleteBackgroundBgm(name, index),
  deleteBackgroundImage: (name: string, index: number) => mockDeleteBackgroundImage(name, index),
  exportBackground: (name: string) => mockExportBackground(name),
  importBackgrounds: (paths: string[]) => mockImportBackgrounds(paths),
  listBackgrounds: () => mockListBackgrounds(),
  saveBackground: (background: Background, originalName?: string) => mockSaveBackground(background, originalName),
  saveBackgroundBgmTags: vi.fn(),
  saveBackgroundImageTags: (input: { bgTags: string; name: string }) => mockSaveBackgroundImageTags(input),
  translateBackgroundFields: (input: unknown) => mockTranslateBackgroundFields(input),
  uploadBackgroundBgm: (input: { bgmTags: string; name: string; paths: string[] }) => mockUploadBackgroundBgm(input),
  uploadBackgroundImages: (input: { bgTags: string; name: string; paths: string[] }) =>
    mockUploadBackgroundImages(input),
}));

const background: Background = {
  bg_tags: "Scene 1: classroom\n",
  bgm_list: [],
  bgm_tags: "",
  name: "School",
  sprite_prefix: "school",
  sprites: [{ path: "D:/backgrounds/school/classroom.png" }],
};

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <I18nProvider language="en">
          <BackgroundManagerPage />
        </I18nProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

function backgroundImagesSection() {
  return document.querySelector<HTMLElement>(".background-images-section")!;
}

function backgroundMusicSection() {
  return document.querySelector<HTMLElement>(".background-music-section")!;
}

describe("BackgroundManagerPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pickerState.paths = [];
    HTMLMediaElement.prototype.load = vi.fn();
    HTMLMediaElement.prototype.pause = vi.fn();
    HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
    mockListBackgrounds.mockResolvedValue([structuredClone(background)]);
    mockSaveBackground.mockImplementation(async (input: Background) => input);
    mockDeleteBackground.mockResolvedValue(undefined);
    mockDeleteBackgroundImage.mockImplementation(async (name: string, index: number) => ({
      ...structuredClone(background),
      name,
      sprites: [{ path: index === 0 ? "D:/backgrounds/school/hall.png" : "D:/backgrounds/school/classroom.png" }],
    }));
    mockDeleteAllBackgroundImages.mockImplementation(async (name: string) => ({
      ...structuredClone(background),
      bg_tags: "",
      name,
      sprites: [],
    }));
    mockDeleteBackgroundBgm.mockImplementation(async (name: string, index: number) => ({
      ...structuredClone(background),
      bgm_list: ["D:/backgrounds/school/theme.mp3", "D:/backgrounds/school/rain.mp3"].filter(
        (_, itemIndex) => itemIndex !== index,
      ),
      bgm_tags: "",
      name,
    }));
    mockDeleteAllBackgroundBgm.mockImplementation(async (name: string) => ({
      ...structuredClone(background),
      bgm_list: [],
      bgm_tags: "",
      name,
    }));
    mockExportBackground.mockResolvedValue("D:/exports/School.bg");
    mockImportBackgrounds.mockImplementation(async (paths: string[]) =>
      paths.map((path, index) => ({
        ...structuredClone(background),
        name: index === 0 ? "Imported School" : `Imported ${index + 1}`,
        sprite_prefix: path,
      })),
    );
    mockOpenExternal.mockResolvedValue(undefined);
    mockSaveBackgroundImageTags.mockImplementation(async ({ bgTags, name }) => ({
      ...structuredClone(background),
      bg_tags: bgTags,
      name,
    }));
    mockTranslateBackgroundFields.mockResolvedValue({
      bgTags: "场景 1: 教室\n",
      bgmRowTags: ["安静"],
      bgmTags: "",
      name: "学校",
    });
    mockUploadBackgroundImages.mockImplementation(async ({ bgTags, name, paths }) => ({
      ...structuredClone(background),
      bg_tags: `${bgTags}Scene 2: uploaded\n`,
      name,
      sprites: [...background.sprites, ...paths.map((path: string) => ({ path }))],
    }));
    mockUploadBackgroundBgm.mockImplementation(async ({ bgmTags, name, paths }) => ({
      ...structuredClone(background),
      bgm_list: [...background.bgm_list, ...paths],
      bgm_tags: `${bgmTags}Music 1: uploaded\n`,
      name,
    }));
  });

  it("keeps a newly saved background selected", async () => {
    mockListBackgrounds.mockResolvedValue([]);
    renderPage();

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "City" } });
    expect(screen.getByLabelText("Resource directory")).toHaveValue("city");
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() =>
      expect(mockSaveBackground).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "City",
          sprite_prefix: "city",
        }),
        undefined,
      ),
    );
    await waitFor(() => expect(screen.getByRole("combobox")).toHaveTextContent("City"));
  });

  it("shows empty and query error states for the background list", async () => {
    mockListBackgrounds.mockResolvedValueOnce([]);
    const emptyRender = renderPage();

    expect(await screen.findByText("Create a background group before using it in templates.")).toBeInTheDocument();
    expect(screen.getAllByText("No backgrounds").length).toBeGreaterThan(0);
    expect(screen.getByText("No background images")).toBeInTheDocument();
    expect(screen.getByText("No BGM entries")).toBeInTheDocument();

    emptyRender.unmount();
    mockListBackgrounds
      .mockRejectedValueOnce(new Error("load failed"))
      .mockResolvedValueOnce([structuredClone(background)]);
    renderPage();

    expect(await screen.findByText("Operation failed")).toBeInTheDocument();
    expect(screen.getByText("load failed")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(mockListBackgrounds).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("School"));
  });

  it("blocks invalid unsaved background actions before calling repositories", async () => {
    mockListBackgrounds.mockResolvedValue([]);
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText("Validation failed")).toBeInTheDocument();
    expect(screen.getByText("Background name is required.")).toBeInTheDocument();
    expect(mockSaveBackground).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(screen.getAllByText("Export").length).toBeGreaterThan(1));
    expect(mockExportBackground).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "AI translate" }));
    await waitFor(() => expect(screen.getAllByText("Validation failed").length).toBeGreaterThan(1));
    expect(mockTranslateBackgroundFields).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Delete failed")).toBeInTheDocument();
    expect(screen.getByText("The background group was not deleted.")).toBeInTheDocument();
    expect(mockDeleteBackground).not.toHaveBeenCalled();
  });

  it("saves background info when batch image tags are confirmed", async () => {
    renderPage();

    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("School"));
    fireEvent.click(within(backgroundImagesSection()).getByRole("button", { name: "Batch tags" }));

    const dialog = screen.getByRole("dialog", { name: "Batch image tags" });
    fireEvent.change(within(dialog).getByLabelText("Image tags"), {
      target: { value: "Scene 1: night classroom\n" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(mockSaveBackground).toHaveBeenCalledWith(
        expect.objectContaining({
          bg_tags: "Scene 1: night classroom\n",
          name: "School",
          sprite_prefix: "school",
        }),
        "School",
      ),
    );
  });

  it("saves background info when batch BGM tags are confirmed", async () => {
    mockListBackgrounds.mockResolvedValue([
      {
        ...structuredClone(background),
        bgm_list: ["D:/backgrounds/school/theme.mp3"],
        bgm_tags: "Music 1: calm\n",
      },
    ]);
    renderPage();

    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("School"));
    fireEvent.click(within(backgroundMusicSection()).getByRole("button", { name: "Batch tags" }));

    const dialog = screen.getByRole("dialog", { name: "Batch BGM tags" });
    fireEvent.change(within(dialog).getByLabelText("BGM tags"), {
      target: { value: "Music 1: tense\n" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(mockSaveBackground).toHaveBeenCalledWith(
        expect.objectContaining({
          bgm_tags: "Music 1: tense\n",
          name: "School",
          sprite_prefix: "school",
        }),
        "School",
      ),
    );
  });

  it("imports packages, uploads resources, exports, and opens background resource links", async () => {
    renderPage();

    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("School"));
    fireEvent.click(screen.getByRole("button", { name: "Community backgrounds" }));
    fireEvent.click(screen.getByRole("button", { name: "Upload contribution" }));
    expect(mockOpenExternal).toHaveBeenCalledTimes(2);
    expect(mockOpenExternal).toHaveBeenCalledWith("https://shinsekai.end0rph1n.icu/resources");

    pickerState.paths = ["D:/packs/school.bg", "D:/packs/extra.bg"];
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Import" })).getByText("Choose mocked paths"));
    await waitFor(() => expect(mockImportBackgrounds).toHaveBeenCalledWith(pickerState.paths));
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("Imported 2"));

    pickerState.paths = ["D:/backgrounds/school/hall.png"];
    fireEvent.click(within(backgroundImagesSection()).getByRole("button", { name: "Upload background" }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Select images or MP4 / WebM videos" })).getByText(
        "Choose mocked paths",
      ),
    );
    await waitFor(() =>
      expect(mockUploadBackgroundImages).toHaveBeenCalledWith({
        bgTags: "Scene 1: classroom\n",
        name: "Imported 2",
        paths: ["D:/backgrounds/school/hall.png"],
      }),
    );

    pickerState.paths = ["D:/backgrounds/school/theme.mp3"];
    fireEvent.click(within(backgroundMusicSection()).getByRole("button", { name: "Upload music" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Select BGM files" })).getByText("Choose mocked paths"));
    await waitFor(() =>
      expect(mockUploadBackgroundBgm).toHaveBeenCalledWith({
        bgmTags: "",
        name: "Imported 2",
        paths: ["D:/backgrounds/school/theme.mp3"],
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(mockExportBackground).toHaveBeenCalledWith("Imported 2"));
  });

  it("translates fields and saves the edited image tag", async () => {
    mockListBackgrounds.mockResolvedValue([
      {
        ...structuredClone(background),
        bgm_list: ["D:/backgrounds/school/theme.mp3"],
        bgm_tags: "Music 1: calm\n",
      },
    ]);
    renderPage();

    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("School"));
    fireEvent.click(screen.getByRole("button", { name: "AI translate" }));

    await waitFor(() =>
      expect(mockTranslateBackgroundFields).toHaveBeenCalledWith({
        bgTags: "Scene 1: classroom\n",
        bgmRowTags: ["calm"],
        bgmTags: "Music 1: calm\n",
        name: "School",
      }),
    );
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("学校"));

    fireEvent.change(screen.getAllByLabelText("Tag")[0], { target: { value: "translated classroom" } });
    fireEvent.click(screen.getByRole("button", { name: "Save description" }));
    await waitFor(() =>
      expect(mockSaveBackgroundImageTags).toHaveBeenCalledWith({
        bgTags: "场景 1：translated classroom\n",
        name: "School",
      }),
    );
  });

  it("keeps the draft unchanged when AI translation returns an error", async () => {
    mockTranslateBackgroundFields.mockResolvedValueOnce({ error: "No translation available" });
    renderPage();

    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("School"));
    fireEvent.click(screen.getByRole("button", { name: "AI translate" }));

    await waitFor(() => expect(mockTranslateBackgroundFields).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("No translation available")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("School");
  });

  it("preserves unsaved image tags when another image is deleted", async () => {
    mockListBackgrounds.mockResolvedValue([
      {
        ...structuredClone(background),
        bg_tags: "Scene 1: classroom\nScene 2: hall\n",
        sprites: [{ path: "D:/backgrounds/school/classroom.png" }, { path: "D:/backgrounds/school/hall.png" }],
      },
    ]);
    renderPage();

    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("School"));
    // The gallery updates its visible items in an effect after the name renders.
    fireEvent.click(await screen.findByTitle("hall.png"));
    fireEvent.change(screen.getByLabelText("Tag"), { target: { value: "unsaved hall edit" } });
    fireEvent.click(await screen.findByTitle("classroom.png"));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    const dialog = screen.getByRole("dialog", { name: "Remove" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => expect(mockDeleteBackgroundImage).toHaveBeenCalledWith("School", 0));
    await waitFor(() => expect(screen.getByLabelText("Tag")).toHaveValue("unsaved hall edit"));
  });

  it("confirms image, bgm, and background deletion actions", async () => {
    const backgroundWithAssets = {
      ...structuredClone(background),
      bgm_list: ["D:/backgrounds/school/theme.mp3", "D:/backgrounds/school/rain.mp3"],
      bgm_tags: "Music 1: calm\nMusic 2: rainy\n",
      sprites: [{ path: "D:/backgrounds/school/classroom.png" }, { path: "D:/backgrounds/school/hall.png" }],
    };
    mockListBackgrounds.mockResolvedValue([backgroundWithAssets]);
    mockDeleteBackgroundImage.mockResolvedValue({
      ...backgroundWithAssets,
      sprites: [{ path: "D:/backgrounds/school/hall.png" }],
    });
    mockDeleteAllBackgroundImages.mockResolvedValue({
      ...backgroundWithAssets,
      bg_tags: "",
      sprites: [],
    });
    renderPage();

    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("School"));

    fireEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]);
    let dialog = screen.getByRole("dialog", { name: "Remove" });
    expect(within(dialog).getByText(/Delete background image #1/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(mockDeleteBackgroundImage).toHaveBeenCalledWith("School", 0));

    fireEvent.click(within(backgroundImagesSection()).getByRole("button", { name: "Delete all" }));
    dialog = screen.getByRole("dialog", { name: "Delete all" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(mockDeleteAllBackgroundImages).toHaveBeenCalledWith("School"));

    fireEvent.click(await screen.findByLabelText("Select 1"));
    fireEvent.click(screen.getByRole("button", { name: "Delete selected BGM" }));
    dialog = screen.getByRole("dialog", { name: "Delete selected BGM" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(mockDeleteBackgroundBgm).toHaveBeenCalledWith("School", 0));

    fireEvent.click(within(backgroundMusicSection()).getByRole("button", { name: "Delete all" }));
    dialog = screen.getByRole("dialog", { name: "Delete all" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(mockDeleteAllBackgroundBgm).toHaveBeenCalledWith("School"));

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    dialog = screen.getByRole("dialog", { name: "Delete background" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(mockDeleteBackground).toHaveBeenCalledWith("School"));
  });

  it("auto-saves BGM tag edits under committed identity and renames backgrounds in place on inline confirm", async () => {
    mockListBackgrounds.mockResolvedValue([
      {
        ...structuredClone(background),
        bgm_list: ["D:/backgrounds/school/theme.mp3"],
        bgm_tags: "音乐 1：平静\n",
        id: "bg-school",
      },
      {
        ...structuredClone(background),
        id: "bg-park",
        name: "Park",
        sprite_prefix: "park",
      },
    ]);
    renderPage();

    const nameInput = await screen.findByLabelText("Name");
    await waitFor(() => expect(nameInput).toHaveValue("School"));

    // Unconfirmed name edit stays isolated while BGM tag auto-saves
    fireEvent.change(nameInput, { target: { value: "Academy" } });
    expect(screen.getByRole("button", { name: "Confirm: Name" })).toBeInTheDocument();

    const tagInputs = screen.getAllByLabelText("Tag");
    fireEvent.change(tagInputs[tagInputs.length - 1], { target: { value: "lively" } });

    await waitFor(
      () =>
        expect(mockSaveBackground).toHaveBeenCalledWith(
          expect.objectContaining({
            bgm_tags: "音乐 1：lively\n",
            id: "bg-school",
            name: "School",
            sprite_prefix: "school",
          }),
          "School",
        ),
      { timeout: 2500 },
    );
    expect(nameInput).toHaveValue("Academy");

    // Confirming inline rename updates the catalog in place without jumping behind Park
    fireEvent.keyDown(nameInput, { key: "Enter" });
    await waitFor(() =>
      expect(mockSaveBackground).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "bg-school",
          name: "Academy",
          sprite_prefix: "school",
        }),
        "School",
      ),
    );
    fireEvent.click(screen.getByRole("combobox"));
    const options = screen.getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["Academy", "Park"]);

    // New generates non-colliding bg_1 and Cancel returns to Academy
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    expect(screen.getByLabelText("Resource directory")).toHaveValue("bg_1");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("Academy"));
  });
});
