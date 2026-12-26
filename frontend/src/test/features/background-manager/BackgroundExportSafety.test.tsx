import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BackgroundManagerPage } from "../../../features/background-manager/BackgroundManagerPage";
import type { Background } from "../../../entities/config/types";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { PlatformRequestError } from "../../../shared/platform/errors";
import { ToastProvider } from "../../../shared/ui";

const pickerState = vi.hoisted(() => ({ paths: [] as string[] }));
const mockListBackgrounds = vi.fn();
const mockSaveBackground = vi.fn();
const mockExportBackground = vi.fn();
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
  openExternal: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../../entities/background/repository", () => ({
  backgroundsQueryKey: ["backgrounds"],
  deleteAllBackgroundBgm: vi.fn(),
  deleteAllBackgroundImages: vi.fn(),
  deleteBackground: vi.fn(),
  deleteBackgroundBgm: vi.fn(),
  deleteBackgroundImage: vi.fn(),
  exportBackground: (name: string) => mockExportBackground(name),
  importBackgrounds: vi.fn(),
  listBackgrounds: () => mockListBackgrounds(),
  saveBackground: (background: Background, originalName?: string) => mockSaveBackground(background, originalName),
  saveBackgroundBgmTags: vi.fn(),
  saveBackgroundImageTags: vi.fn(),
  translateBackgroundFields: vi.fn(),
  uploadBackgroundBgm: vi.fn(),
  uploadBackgroundImages: (input: { bgTags: string; name: string; paths: string[] }) =>
    mockUploadBackgroundImages(input),
}));

const defaultBackground: Background = {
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

describe("BackgroundManagerPage export safety & prefix path updates", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pickerState.paths = [];
    HTMLMediaElement.prototype.load = vi.fn();
    HTMLMediaElement.prototype.pause = vi.fn();
    HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
    mockListBackgrounds.mockResolvedValue([structuredClone(defaultBackground)]);
    mockSaveBackground.mockImplementation(async (input: Background) => input);
    mockExportBackground.mockResolvedValue("output/School.bg");
  });

  it("disables Export while image upload is in flight so incomplete uploads cannot be exported", async () => {
    let resolveUpload!: (value: Background) => void;
    mockUploadBackgroundImages.mockImplementationOnce(
      () =>
        new Promise<Background>((resolve) => {
          resolveUpload = resolve;
        }),
    );
    renderPage();

    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("School"));
    pickerState.paths = ["D:/backgrounds/school/hall.png"];
    fireEvent.click(screen.getByRole("button", { name: "Upload background" }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Select images or MP4 / WebM videos" })).getByText(
        "Choose mocked paths",
      ),
    );

    const exportButton = await screen.findByRole("button", { name: "Export" });
    await waitFor(() => expect(exportButton).toBeDisabled());
    fireEvent.click(exportButton);
    expect(mockExportBackground).not.toHaveBeenCalled();

    resolveUpload({
      ...structuredClone(defaultBackground),
      bg_tags: "Scene 1: classroom\nScene 2: uploaded\n",
      sprites: [...defaultBackground.sprites, { path: "D:/backgrounds/school/hall.png" }],
    });

    await waitFor(() => expect(exportButton).not.toBeDisabled());
    fireEvent.click(exportButton);
    await waitFor(() => expect(mockExportBackground).toHaveBeenCalledWith("School"));
  });

  it("flushes pending debounced tag edits before calling exportBackground", async () => {
    const callOrder: string[] = [];
    mockSaveBackground.mockImplementationOnce(async (input: Background) => {
      callOrder.push("save");
      return input;
    });
    mockExportBackground.mockImplementationOnce(async () => {
      callOrder.push("export");
      return "output/School.bg";
    });
    renderPage();

    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("School"));
    fireEvent.change(screen.getAllByLabelText("Tag")[0], { target: { value: "flushed tag" } });
    fireEvent.click(screen.getByRole("button", { name: "Export" }));

    await waitFor(() => expect(mockExportBackground).toHaveBeenCalledWith("School"));
    expect(callOrder).toEqual(["save", "export"]);
  });

  it("displays localized error message when export rejects with PlatformRequestError", async () => {
    mockExportBackground.mockRejectedValueOnce(
      new PlatformRequestError("raw error", 400, "bg_export_image_missing", {
        index: 1,
        name: "School",
        path: "classroom.png",
      }),
    );
    renderPage();

    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("School"));
    fireEvent.click(screen.getByRole("button", { name: "Export" }));

    expect(await screen.findByText("Export failed")).toBeInTheDocument();
    expect(screen.getByText('Background "School" image #1 source file is missing: classroom.png')).toBeInTheDocument();
  });

  it("updates draft sprites and bgm_list paths in place after inline sprite_prefix confirm", async () => {
    const initialBg: Background = {
      bg_tags: "Scene 1: classroom\n",
      bgm_list: ["data/bgm/school/theme.mp3"],
      bgm_tags: "Music 1: calm\n",
      id: "bg-school",
      name: "School",
      sprite_prefix: "school",
      sprites: [{ path: "data/backgrounds/school/classroom.png" }],
    };
    const relocatedBg: Background = {
      ...structuredClone(initialBg),
      bgm_list: ["data/bgm/campus/theme.mp3"],
      sprite_prefix: "campus",
      sprites: [{ path: "data/backgrounds/campus/classroom.png" }],
    };
    mockListBackgrounds.mockResolvedValue([structuredClone(initialBg)]);
    mockSaveBackground.mockResolvedValueOnce(relocatedBg);
    renderPage();

    const prefixInput = await screen.findByLabelText("Resource directory");
    await waitFor(() => expect(prefixInput).toHaveValue("school"));
    expect(screen.getByTitle("data/backgrounds/school/classroom.png")).toBeInTheDocument();
    expect(screen.getByTitle("data/bgm/school/theme.mp3")).toBeInTheDocument();

    fireEvent.change(prefixInput, { target: { value: "campus" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm: Resource directory" }));

    await waitFor(() => expect(prefixInput).toHaveValue("campus"));
    await waitFor(() => expect(screen.getByTitle("data/backgrounds/campus/classroom.png")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByTitle("data/bgm/campus/theme.mp3")).toBeInTheDocument());
    expect(screen.queryByTitle("data/bgm/school/theme.mp3")).not.toBeInTheDocument();
  });

  it("aborts export and does not call exportBackground when pending auto-save fails", async () => {
    mockSaveBackground.mockRejectedValueOnce(new Error("disk write failed"));
    renderPage();

    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("School"));
    fireEvent.change(screen.getAllByLabelText("Tag")[0], { target: { value: "unsaved tag" } });
    fireEvent.click(screen.getByRole("button", { name: "Export" }));

    await waitFor(() => expect(mockSaveBackground).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "Export" })).toBeDisabled());
    expect(mockExportBackground).not.toHaveBeenCalled();
    expect(await screen.findByText("Export failed")).toBeInTheDocument();
    expect(screen.getAllByText("disk write failed").length).toBeGreaterThanOrEqual(1);
  });

  it("disables Export when auto-save has failed and re-enables after retry succeeds", async () => {
    mockSaveBackground.mockRejectedValueOnce(new Error("temporary save failure"));
    renderPage();

    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("School"));
    fireEvent.change(screen.getAllByLabelText("Tag")[0], { target: { value: "retry tag" } });

    const retryButton = await screen.findByRole("button", { name: "Retry" }, { timeout: 2500 });
    expect(screen.getByRole("button", { name: "Export" })).toBeDisabled();
    expect(mockExportBackground).not.toHaveBeenCalled();

    fireEvent.click(retryButton);
    await waitFor(() => expect(screen.getByRole("button", { name: "Export" })).not.toBeDisabled());

    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(mockExportBackground).toHaveBeenCalledWith("School"));
  });

  describe("batch export", () => {
    const otherBackground: Background = { ...defaultBackground, name: "Harbor", sprite_prefix: "harbor" };

    async function editTagThenBatchExport(...names: string[]) {
      mockListBackgrounds.mockResolvedValue([structuredClone(defaultBackground), structuredClone(otherBackground)]);
      renderPage();
      await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("School"));
      fireEvent.change(screen.getAllByLabelText("Tag")[0], { target: { value: "just typed" } });
      fireEvent.click(screen.getByRole("button", { name: "Batch manage" }));
      const dialog = screen.getByRole("dialog", { name: "Batch manage background groups" });
      for (const name of names) {
        fireEvent.click(within(dialog).getByRole("checkbox", { name: `Select "${name}"` }));
      }
      fireEvent.click(within(dialog).getByRole("button", { name: `Export (${names.length})` }));
    }

    it("saves the open background before it is exported", async () => {
      const callOrder: string[] = [];
      mockSaveBackground.mockImplementation(async (input: Background) => {
        callOrder.push(`save ${input.name}`);
        return input;
      });
      mockExportBackground.mockImplementation(async (name: string) => {
        callOrder.push(`export ${name}`);
        return `output/${name}.bg`;
      });

      await editTagThenBatchExport("School", "Harbor");

      await waitFor(() => expect(callOrder).toEqual(["save School", "export School", "export Harbor"]));
    });

    it("exports nothing when the open background cannot be saved", async () => {
      mockSaveBackground.mockRejectedValue(new Error("disk write failed"));

      await editTagThenBatchExport("School");

      expect(await screen.findByText("Export failed")).toBeInTheDocument();
      expect(mockExportBackground).not.toHaveBeenCalled();
    });

    it("still exports the others while the open background cannot be saved", async () => {
      mockSaveBackground.mockRejectedValue(new Error("disk write failed"));

      await editTagThenBatchExport("Harbor");

      await waitFor(() => expect(mockExportBackground).toHaveBeenCalledWith("Harbor"));
    });
  });
});
