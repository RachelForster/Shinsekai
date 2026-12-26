import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Background } from "../../../entities/config/types";
import { BackgroundManagerPage } from "../../../features/background-manager/BackgroundManagerPage";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { ToastProvider } from "../../../shared/ui";

const mockDeleteBackground = vi.fn();
const mockExportBackground = vi.fn();
const mockImportBackgrounds = vi.fn();
const mockListBackgrounds = vi.fn();
const mockSaveBackground = vi.fn();

vi.mock("../../../entities/background/repository", () => ({
  autoLabelBackgroundImages: vi.fn(),
  backgroundsQueryKey: ["backgrounds"] as const,
  deleteAllBackgroundBgm: vi.fn(),
  deleteAllBackgroundImages: vi.fn(),
  deleteBackground: (...args: unknown[]) => mockDeleteBackground(...args),
  deleteBackgroundBgm: vi.fn(),
  deleteBackgroundImage: vi.fn(),
  exportBackground: (...args: unknown[]) => mockExportBackground(...args),
  importBackgrounds: (...args: unknown[]) => mockImportBackgrounds(...args),
  listBackgrounds: () => mockListBackgrounds(),
  saveBackground: (...args: unknown[]) => mockSaveBackground(...args),
  saveBackgroundBgmTags: vi.fn(),
  saveBackgroundImageTags: vi.fn(),
  translateBackgroundFields: vi.fn(),
  uploadBackgroundBgm: vi.fn(),
  uploadBackgroundImages: vi.fn(),
}));

vi.mock("../../../entities/files/repository", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../entities/files/repository")>();
  return {
    ...actual,
    fileUrl: (path: string) => path,
    mediaUrl: (path: string) => path,
    openExternal: vi.fn(),
  };
});

vi.mock("../../../entities/knowledge/repository", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../entities/knowledge/repository")>();
  return {
    ...actual,
    listKnowledgeBindings: vi.fn().mockResolvedValue([]),
    listKnowledgeInstances: vi.fn().mockResolvedValue([]),
    saveKnowledgeBindings: vi.fn(),
  };
});

vi.mock("../../../features/media-auto-label/useVisionAvailability", () => ({
  useVisionAvailability: () => false,
}));

const sampleBackground: Background = {
  bg_tags: "背景 1：教室\n",
  bgm_list: ["D:/backgrounds/school/theme.mp3"],
  bgm_tags: "音乐 1：平静\n",
  id: "bg-school",
  name: "School",
  sprite_prefix: "school",
  sprites: [{ path: "D:/backgrounds/school/classroom.png" }],
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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

beforeEach(() => {
  vi.clearAllMocks();
  mockListBackgrounds.mockResolvedValue([structuredClone(sampleBackground)]);
  mockSaveBackground.mockImplementation(async (next: Background) => structuredClone(next));
});

afterEach(() => {
  cleanup();
});

describe("BackgroundManagerPage batch management safeguards", () => {
  it("disables batch management while an identity rename save is in flight", async () => {
    let resolveRename!: (value: Background) => void;
    mockSaveBackground.mockImplementation(
      () =>
        new Promise<Background>((resolve) => {
          resolveRename = resolve;
        }),
    );
    renderPage();

    const nameInput = await screen.findByLabelText("Name");
    await waitFor(() => expect(nameInput).toHaveValue("School"));

    const batchButton = screen.getByRole("button", { name: "Batch manage" });
    expect(batchButton).toBeEnabled();

    fireEvent.change(nameInput, { target: { value: "Academy" } });
    fireEvent.keyDown(nameInput, { key: "Enter" });

    await waitFor(() => expect(batchButton).toBeDisabled());

    resolveRename({ ...structuredClone(sampleBackground), name: "Academy" });
    await waitFor(() => expect(batchButton).toBeEnabled());
  });

  it("restores autosave when batch deletion fails on the active background", async () => {
    mockDeleteBackground.mockRejectedValueOnce(new Error("delete failed"));
    renderPage();

    const nameInput = await screen.findByLabelText("Name");
    await waitFor(() => expect(nameInput).toHaveValue("School"));

    fireEvent.click(screen.getByRole("button", { name: "Batch manage" }));
    const batchDialog = screen.getByRole("dialog", { name: "Batch manage background groups" });
    fireEvent.click(within(batchDialog).getByRole("checkbox", { name: 'Select "School"' }));
    fireEvent.click(within(batchDialog).getByRole("button", { name: "Delete (1)" }));

    const confirmDialog = screen.getByRole("dialog", { name: "Delete 1 background group(s)" });
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(mockDeleteBackground).toHaveBeenCalledWith("School"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Delete 1 background group(s)" })).toBeNull());

    fireEvent.click(within(batchDialog).getAllByRole("button", { name: "Close" })[0]);

    const tagInputs = screen.getAllByLabelText("Tag");
    fireEvent.change(tagInputs[tagInputs.length - 1], { target: { value: "bright" } });

    await waitFor(
      () =>
        expect(mockSaveBackground).toHaveBeenCalledWith(
          expect.objectContaining({
            bgm_tags: "音乐 1：bright\n",
            name: "School",
          }),
          "School",
        ),
      { timeout: 2500 },
    );
  });
});
