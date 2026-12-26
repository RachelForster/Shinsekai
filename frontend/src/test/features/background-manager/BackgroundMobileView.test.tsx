import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Background } from "../../../entities/config/types";
import {
  barTitle,
  chooseFromAddSheet,
  createButton,
  deferred,
  deleteOpenGroup,
  goBack,
  group,
  images,
  nameInput,
  openGroup,
  renderPage,
  runMenuRow,
  trackTagInput,
  view,
} from "./backgroundPhonePage";

const repository = vi.hoisted(() => ({
  autoLabelBackgroundImages: vi.fn(),
  deleteBackground: vi.fn(),
  exportBackground: vi.fn(),
  importBackgrounds: vi.fn(),
  listBackgrounds: vi.fn(),
  listSlots: vi.fn(),
  saveBackground: vi.fn(),
  uploadBackgroundImages: vi.fn(),
}));

vi.mock("../../../features/media-auto-label/useVisionAvailability", () => ({ useVisionAvailability: () => true }));
vi.mock("../../../features/knowledge-manager/KnowledgeManagerPage", () => ({ KnowledgeManagerPage: () => null }));

vi.mock("../../../shared/ui", async () => {
  const actual = await vi.importActual<typeof import("../../../shared/ui")>("../../../shared/ui");
  return {
    ...actual,
    PathPickerDialog: ({ onClose, onSelectMany, open }: ComponentProps<typeof actual.PathPickerDialog>) =>
      open ? (
        <button
          onClick={() => {
            onSelectMany?.(["D:/packs/picked"]);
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
  fileThumbnailBatch: vi.fn().mockResolvedValue({}),
  fileThumbnailUrl: (path: string) => `thumb://${path}`,
  fileUrl: (path: string) => `asset://${path}`,
  openExternal: vi.fn(),
}));

vi.mock("../../../entities/background/repository", () => ({
  autoLabelBackgroundImages: repository.autoLabelBackgroundImages,
  backgroundsQueryKey: ["backgrounds"],
  deleteBackground: repository.deleteBackground,
  exportBackground: repository.exportBackground,
  importBackgrounds: (paths: string[]) => repository.importBackgrounds(paths),
  listBackgrounds: () => repository.listBackgrounds(),
  saveBackground: repository.saveBackground,
  uploadBackgroundImages: repository.uploadBackgroundImages,
}));

vi.mock("../../../entities/plugin/repository", async () => ({
  ...(await vi.importActual<object>("../../../entities/plugin/repository")),
  listPluginSlotContributions: () => repository.listSlots(),
}));

describe("BackgroundManagerPage on a phone", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("matchMedia", (query: string) => ({
      addEventListener: () => undefined,
      matches: query === "(max-width: 760px)",
      removeEventListener: () => undefined,
    }));
    HTMLMediaElement.prototype.load = vi.fn();
    HTMLMediaElement.prototype.pause = vi.fn();
    repository.listBackgrounds.mockResolvedValue([group("Alpha"), group("Beta")]);
    repository.saveBackground.mockImplementation(async (input: Background) => input);
    repository.listSlots.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("keeps a new group that is being typed when the list is refreshed, and drops it on leaving", async () => {
    const client = renderPage();
    await openGroup("Beta");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(view()).toHaveAttribute("data-view", "list"));

    chooseFromAddSheet("New background group");
    fireEvent.change(nameInput(), { target: { value: "My new group" } });

    repository.listBackgrounds.mockResolvedValue([group("Alpha")]);
    await act(() => client.invalidateQueries({ queryKey: ["backgrounds"] }));
    await waitFor(() =>
      expect(document.querySelector('.background-page__group-select option[value="Beta"]')).toBeNull(),
    );

    expect(barTitle().getByRole("heading", { name: "New background group" })).toBeInTheDocument();
    expect(nameInput()).toHaveValue("My new group");

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await openGroup("Alpha");
    expect(nameInput()).toHaveValue("Alpha");
  });

  it("does not put a late upload's pictures into the new group", async () => {
    const upload = deferred<Background>();
    repository.uploadBackgroundImages.mockReturnValue(upload.promise);
    renderPage();
    await openGroup("Alpha");
    fireEvent.click(within(document.querySelector<HTMLElement>("#background-images")!).getByText(/^Upload/));
    fireEvent.click(screen.getByRole("button", { name: "Pick file" }));
    await waitFor(() => expect(repository.uploadBackgroundImages).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(view()).toHaveAttribute("data-view", "list"));

    chooseFromAddSheet("New background group");
    fireEvent.change(nameInput(), { target: { value: "Fresh" } });
    await act(async () => upload.resolve({ ...group("Alpha"), sprites: [{ path: "D:/a.png" }, { path: "D:/b.png" }] }));

    const create = document.querySelector<HTMLElement>(".background-page__package-actions > .button--primary")!;
    fireEvent.click(create);
    await waitFor(() => expect(repository.saveBackground).toHaveBeenCalled());
    expect(repository.saveBackground.mock.calls[0][0]).toMatchObject({ bg_tags: "", name: "Fresh", sprites: [] });
  });

  it("shows that an import runs, and leaves the open group alone when it ends", async () => {
    const pack = deferred<Background[]>();
    repository.importBackgrounds.mockReturnValue(pack.promise);
    renderPage();
    await within(view()).findByRole("button", { name: /^Alpha/ });
    chooseFromAddSheet("Import a background pack");
    fireEvent.click(screen.getByRole("button", { name: "Pick file" }));

    expect(await within(view()).findByRole("button", { name: "Importing…" })).toHaveAttribute("aria-busy", "true");
    expect(repository.importBackgrounds).toHaveBeenCalledWith(["D:/packs/picked"]);
    await openGroup("Beta");

    repository.listBackgrounds.mockResolvedValue([group("Alpha"), group("Beta"), group("Pack")]);
    await act(async () => pack.resolve([group("Pack")]));

    expect(await screen.findByText("Imported 1 background groups")).toBeInTheDocument();
    expect(barTitle().getByRole("heading", { name: "Beta" })).toBeInTheDocument();
    expect(nameInput()).toHaveValue("Beta");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await within(view()).findByRole("button", { name: /^Pack/ })).toBeInTheDocument();
    expect(within(view()).getByRole("button", { name: "Add backgrounds" })).toHaveAttribute("aria-busy", "false");
  });

  it("keeps a new group that is being typed when an import ends", async () => {
    const pack = deferred<Background[]>();
    repository.importBackgrounds.mockReturnValue(pack.promise);
    renderPage();
    await within(view()).findByRole("button", { name: /^Alpha/ });
    chooseFromAddSheet("Import a background pack");
    fireEvent.click(screen.getByRole("button", { name: "Pick file" }));
    await within(view()).findByRole("button", { name: "Importing…" });
    chooseFromAddSheet("New background group", "Importing…");
    fireEvent.change(nameInput(), { target: { value: "My new group" } });

    await act(async () => pack.resolve([group("Pack")]));

    expect(barTitle().getByRole("heading", { name: "New background group" })).toBeInTheDocument();
    expect(nameInput()).toHaveValue("My new group");
  });

  it("leaves the open group alone when a create ends late", async () => {
    const save = deferred<Background>();
    repository.saveBackground.mockReturnValue(save.promise);
    renderPage();
    await within(view()).findByRole("button", { name: /^Alpha/ });
    chooseFromAddSheet("New background group");
    fireEvent.change(nameInput(), { target: { value: "Late" } });
    fireEvent.click(createButton());
    await goBack();
    await openGroup("Beta");

    await act(async () => save.resolve(group("Late")));

    expect(await screen.findByText("Background saved")).toBeInTheDocument();
    expect(barTitle().getByRole("heading", { name: "Beta" })).toBeInTheDocument();
    expect(nameInput()).toHaveValue("Beta");
    await goBack();
    expect(within(view()).getByRole("button", { name: /^Late/ })).toBeInTheDocument();
  });

  it("keeps a second new group that is being typed when the first create ends", async () => {
    const save = deferred<Background>();
    repository.saveBackground.mockReturnValue(save.promise);
    renderPage();
    await within(view()).findByRole("button", { name: /^Alpha/ });
    chooseFromAddSheet("New background group");
    fireEvent.change(nameInput(), { target: { value: "First" } });
    fireEvent.click(createButton());
    await goBack();
    chooseFromAddSheet("New background group");
    fireEvent.change(nameInput(), { target: { value: "Second" } });

    await act(async () => save.resolve(group("First")));

    expect(await screen.findByText("Background saved")).toBeInTheDocument();
    expect(barTitle().getByRole("heading", { name: "New background group" })).toBeInTheDocument();
    expect(nameInput()).toHaveValue("Second");
  });

  it("leaves the open group alone when a bulk tag save ends late", async () => {
    const save = deferred<Background>();
    repository.saveBackground.mockReturnValue(save.promise);
    renderPage();
    await openGroup("Alpha");
    fireEvent.click(images().getByRole("button", { name: "Batch tags" }));
    const dialog = within(screen.getByRole("dialog", { name: "Batch image tags" }));
    fireEvent.change(dialog.getByRole("textbox"), { target: { value: "Scene 1: harbour" } });
    fireEvent.click(dialog.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(repository.saveBackground).toHaveBeenCalledTimes(1));
    await goBack();
    await openGroup("Beta");

    await act(async () => save.resolve({ ...group("Alpha"), bg_tags: "Scene 1: harbour" }));

    expect(await screen.findByText("Background saved")).toBeInTheDocument();
    expect(barTitle().getByRole("heading", { name: "Beta" })).toBeInTheDocument();
    expect(images().getByDisplayValue("Beta")).toBeInTheDocument();
    await goBack();
    await openGroup("Alpha");
    expect(images().getByDisplayValue("harbour")).toBeInTheDocument();
  });

  it("puts labels that end late into the group they were made for", async () => {
    const plain = { ...group("Alpha"), bg_tags: "" };
    const labels = deferred<object>();
    repository.listBackgrounds.mockResolvedValue([plain, group("Beta")]);
    repository.autoLabelBackgroundImages.mockReturnValue(labels.promise);
    const client = renderPage();
    await openGroup("Alpha");
    fireEvent.click(images().getByRole("button", { name: "Smart labeling" }));
    await waitFor(() => expect(repository.autoLabelBackgroundImages).toHaveBeenCalled());
    expect(repository.autoLabelBackgroundImages.mock.calls[0][0]).toBe("Alpha");
    await goBack();
    await openGroup("Beta");

    const refresh = deferred<Background[]>();
    repository.listBackgrounds.mockReturnValue(refresh.promise);
    const tags = "Scene 1: harbour";
    await act(async () => labels.resolve({ annotatedCount: 1, failedCount: 0, failures: [], skippedCount: 0, tags }));

    expect(images().getByDisplayValue("Beta")).toBeInTheDocument();
    const shown = client.getQueryData<Background[]>(["backgrounds"])!;
    expect(shown.map((item) => [item.name, item.bg_tags])).toEqual([
      ["Alpha", tags],
      ["Beta", group("Beta").bg_tags],
    ]);
    // Longer than the wait before an automatic save: nothing may be written into the group that is open.
    await act(async () => refresh.resolve([{ ...plain, bg_tags: tags }, group("Beta")]));
    await act(() => new Promise((done) => setTimeout(done, 800)));
    expect(repository.saveBackground).not.toHaveBeenCalled();
  });

  it("keeps the loaded groups on the screen when a refresh fails, with the error above them", async () => {
    const client = renderPage();
    await within(view()).findByRole("button", { name: /^Alpha/ });
    repository.listBackgrounds.mockRejectedValue(new Error("link is down"));
    await act(() => client.invalidateQueries({ queryKey: ["backgrounds"] }));

    const error = await screen.findByText("link is down");
    const card = within(view()).getByRole("button", { name: /^Alpha/ });
    expect(within(view()).getByRole("button", { name: /^Beta/ })).toBeInTheDocument();
    expect(within(view()).getByRole("button", { name: "Add backgrounds" })).toBeInTheDocument();
    expect(error.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    repository.listBackgrounds.mockResolvedValue([group("Alpha")]);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByText("link is down")).not.toBeInTheDocument());
    expect(within(view()).queryByRole("button", { name: /^Beta/ })).not.toBeInTheDocument();
  });

  it("takes a group off the list while its delete runs, and brings it back if that fails", async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    repository.deleteBackground.mockImplementation((name: string) => (name === "Beta" ? first : second).promise);
    renderPage();
    await openGroup("Beta");
    await deleteOpenGroup();
    await waitFor(() => expect(within(view()).queryByRole("button", { name: /^Beta/ })).not.toBeInTheDocument());

    await openGroup("Alpha");
    await deleteOpenGroup();
    expect(await within(view()).findByText("No backgrounds")).toBeInTheDocument();

    // The list is not loaded again yet when the first delete ends.
    repository.listBackgrounds.mockReturnValue(new Promise(() => undefined));
    await act(async () => first.resolve());
    expect(await screen.findByText("Background deleted")).toBeInTheDocument();
    expect(within(view()).queryByRole("button", { name: /^Beta/ })).not.toBeInTheDocument();

    await act(async () => second.reject(new Error("disk is busy")));
    expect(await within(view()).findByRole("button", { name: /^Alpha/ })).toBeInTheDocument();
    expect(within(view()).queryByRole("button", { name: /^Beta/ })).not.toBeInTheDocument();
  });

  it("saves edits again after a delete that failed", async () => {
    repository.deleteBackground.mockRejectedValue(new Error("disk is busy"));
    renderPage();
    await openGroup("Beta");
    await deleteOpenGroup();
    await screen.findByText("disk is busy");

    await openGroup("Beta");
    fireEvent.change(trackTagInput(), { target: { value: "calm" } });

    await waitFor(() => expect(repository.saveBackground).toHaveBeenCalledTimes(1), { timeout: 2000 });
    expect(repository.saveBackground.mock.calls[0][0]).toMatchObject({ name: "Beta" });
    expect(repository.saveBackground.mock.calls[0][0].bgm_tags).toContain("calm");
  });

  it("puts Retry for a failed save beside the menu, outside the status line", async () => {
    repository.saveBackground.mockRejectedValueOnce(new Error("offline"));
    renderPage();
    await openGroup("Beta");
    fireEvent.change(trackTagInput(), { target: { value: "calm" } });

    const retry = await within(screen.getByTestId("bar-end")).findByRole(
      "button",
      { name: "Retry" },
      { timeout: 2000 },
    );
    expect(barTitle().getByRole("status")).toHaveTextContent("Auto-save failed");
    expect(barTitle().queryByRole("button")).not.toBeInTheDocument();
    fireEvent.click(retry);

    await waitFor(() => expect(repository.saveBackground).toHaveBeenCalledTimes(2));
    expect(within(screen.getByTestId("bar-end")).queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("shows that an export runs", async () => {
    const file = deferred<string>();
    repository.exportBackground.mockReturnValue(file.promise);
    renderPage();
    await openGroup("Beta");
    runMenuRow("Export as a background pack");

    await waitFor(() => expect(barTitle().getByRole("status")).toHaveTextContent("Exporting…"));
    await act(async () => file.resolve("D:/exports/Beta.bg"));
    await waitFor(() => expect(barTitle().getByRole("status")).not.toHaveTextContent("Exporting…"));
  });

  it("shows a running export only on the group that is being exported", async () => {
    repository.exportBackground.mockReturnValue(new Promise(() => undefined));
    renderPage();
    await openGroup("Beta");
    runMenuRow("Export as a background pack");
    await waitFor(() => expect(barTitle().getByRole("status")).toHaveTextContent("Exporting…"));
    await goBack();

    await openGroup("Alpha");
    expect(screen.getByTestId("bar-title")).not.toHaveTextContent("Exporting…");
    fireEvent.click(within(screen.getByTestId("bar-end")).getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("button", { name: /^Export as a background pack/ })).toBeDisabled();
    expect(screen.getByText("Exporting another group…")).toBeInTheDocument();
    fireEvent.change(trackTagInput(), { target: { value: "calm" } });
    await waitFor(() => expect(barTitle().getByRole("status")).toHaveTextContent("Auto-saved"), { timeout: 2000 });
    await goBack();

    chooseFromAddSheet("New background group");
    expect(barTitle().getByRole("heading", { name: "New background group" })).toBeInTheDocument();
    expect(screen.getByTestId("bar-title")).not.toHaveTextContent("Exporting…");
    await goBack();

    await openGroup("Beta");
    expect(barTitle().getByRole("status")).toHaveTextContent("Exporting…");
  });

  it("offers plugin buttons on an open group", async () => {
    repository.listSlots.mockResolvedValue([
      {
        actionLabel: "Tidy up",
        actionable: true,
        description: "",
        id: "tidy",
        pluginId: "demo",
        slot: "background-header-actions",
        title: "Tidy up",
        variant: "primary",
      },
    ]);
    renderPage();
    await openGroup("Beta");
    expect(await within(view()).findByRole("button", { name: "Tidy up" })).toBeInTheDocument();
  });
});
