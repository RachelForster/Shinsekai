import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Effect } from "../../../entities/config/types";
import {
  barTitle,
  colorInput,
  createButton,
  deferred,
  deleteOpenScheme,
  goBack,
  nameInput,
  openAddSheet,
  openScheme,
  renderPage,
  runMenuRow,
  scheme,
  view,
} from "./effectPhonePage";

const repository = vi.hoisted(() => ({
  deleteEffect: vi.fn(),
  exportEffect: vi.fn(),
  importEffects: vi.fn(),
  listEffects: vi.fn(),
  listSlots: vi.fn(),
  openExternal: vi.fn(),
  saveEffect: vi.fn(),
  uploadEffectAudio: vi.fn(),
}));

vi.mock("../../../shared/ui", async () => {
  const actual = await vi.importActual<typeof import("../../../shared/ui")>("../../../shared/ui");
  return {
    ...actual,
    PathPickerDialog: ({ onClose, onSelectMany, open }: ComponentProps<typeof actual.PathPickerDialog>) =>
      open ? (
        <button
          onClick={() => {
            onSelectMany?.(["D:/packs/picked.ef"]);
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
  openExternal: (url: string) => repository.openExternal(url),
}));

vi.mock("../../../entities/effect/repository", () => ({
  deleteEffect: repository.deleteEffect,
  effectsQueryKey: ["effects"],
  exportEffect: repository.exportEffect,
  importEffects: (paths: string[]) => repository.importEffects(paths),
  listEffects: () => repository.listEffects(),
  saveEffect: repository.saveEffect,
  uploadEffectAudio: repository.uploadEffectAudio,
}));

vi.mock("../../../entities/plugin/repository", async () => ({
  ...(await vi.importActual<object>("../../../entities/plugin/repository")),
  listPluginSlotContributions: () => repository.listSlots(),
}));

describe("EffectManagerPage on a phone", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("matchMedia", (query: string) => ({
      addEventListener: () => undefined,
      matches: query === "(max-width: 760px)",
      removeEventListener: () => undefined,
    }));
    HTMLMediaElement.prototype.load = vi.fn();
    HTMLMediaElement.prototype.pause = vi.fn();
    repository.listEffects.mockResolvedValue([scheme("Rain"), scheme("Spark")]);
    repository.saveEffect.mockImplementation(async (input: Effect) => input);
    repository.listSlots.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("keeps a new scheme that is being typed when the list is refreshed", async () => {
    const client = renderPage();
    await openScheme("Spark");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(view()).toHaveAttribute("data-view", "list"));

    fireEvent.click(openAddSheet().getByRole("button", { name: "New effect scheme" }));
    fireEvent.change(nameInput(), { target: { value: "My scheme" } });
    repository.listEffects.mockResolvedValue([scheme("Rain")]);
    await act(() => client.invalidateQueries({ queryKey: ["effects"] }));
    await waitFor(() => expect(document.querySelector('.effect-page__group-select option[value="Spark"]')).toBeNull());

    expect(barTitle().getByRole("heading", { name: "New effect scheme" })).toBeInTheDocument();
    expect(nameInput()).toHaveValue("My scheme");
  });

  it("does not put a late upload's sounds into the new scheme", async () => {
    const upload = deferred<Effect>();
    repository.uploadEffectAudio.mockReturnValue(upload.promise);
    renderPage();
    await openScheme("Rain");
    fireEvent.click(screen.getByRole("button", { name: "Upload Audio" }));
    fireEvent.click(screen.getByRole("button", { name: "Pick file" }));
    await waitFor(() => expect(repository.uploadEffectAudio).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(view()).toHaveAttribute("data-view", "list"));

    fireEvent.click(openAddSheet().getByRole("button", { name: "New effect scheme" }));
    fireEvent.change(nameInput(), { target: { value: "Fresh" } });
    await act(async () => upload.resolve({ ...scheme("Rain"), audio_list: ["D:/a.wav", "D:/b.wav"] }));

    fireEvent.click(createButton());
    await waitFor(() => expect(repository.saveEffect).toHaveBeenCalled());
    expect(repository.saveEffect.mock.calls[0][0]).toMatchObject({ audio_list: [], name: "Fresh" });
  });

  it("shows that an import runs, and leaves the open scheme alone when it ends", async () => {
    const pack = deferred<Effect[]>();
    repository.importEffects.mockReturnValue(pack.promise);
    renderPage();
    await within(view()).findByRole("button", { name: /^Rain/ });
    fireEvent.click(openAddSheet().getByRole("button", { name: "Import an effect pack" }));
    fireEvent.click(screen.getByRole("button", { name: "Pick file" }));
    await within(view()).findByRole("button", { name: "Importing…" });
    await openScheme("Rain");

    repository.listEffects.mockResolvedValue([scheme("Rain"), scheme("Spark"), scheme("Pack")]);
    await act(async () => pack.resolve([scheme("Pack")]));

    expect(await screen.findByText("Imported 1 effect scheme(s)")).toBeInTheDocument();
    expect(barTitle().getByRole("heading", { name: "Rain" })).toBeInTheDocument();
    expect(nameInput()).toHaveValue("Rain");
  });

  it("leaves the open scheme alone when a create ends late", async () => {
    const save = deferred<Effect>();
    repository.saveEffect.mockReturnValue(save.promise);
    renderPage();
    await within(view()).findByRole("button", { name: /^Rain/ });
    fireEvent.click(openAddSheet().getByRole("button", { name: "New effect scheme" }));
    fireEvent.change(nameInput(), { target: { value: "Late" } });
    fireEvent.click(createButton());
    await goBack();
    await openScheme("Spark");

    repository.listEffects.mockResolvedValue([scheme("Rain"), scheme("Spark"), scheme("Late")]);
    await act(async () => save.resolve(scheme("Late")));

    expect(await screen.findByText("Effect scheme saved")).toBeInTheDocument();
    expect(barTitle().getByRole("heading", { name: "Spark" })).toBeInTheDocument();
    expect(nameInput()).toHaveValue("Spark");
    await goBack();
    expect(within(view()).getByRole("button", { name: /^Late/ })).toBeInTheDocument();
  });

  it("does not ask for a new scheme's sounds once another scheme is open", async () => {
    const save = deferred<Effect>();
    repository.saveEffect.mockReturnValue(save.promise);
    renderPage();
    await within(view()).findByRole("button", { name: /^Rain/ });
    fireEvent.click(openAddSheet().getByRole("button", { name: "New effect scheme" }));
    fireEvent.change(nameInput(), { target: { value: "Late" } });
    fireEvent.click(screen.getByRole("button", { name: "Upload Audio" }));
    await waitFor(() => expect(repository.saveEffect).toHaveBeenCalledTimes(1));
    await goBack();
    await openScheme("Spark");

    await act(async () => save.resolve(scheme("Late")));

    expect(await screen.findByText("Effect scheme saved")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pick file" })).not.toBeInTheDocument();
  });

  it("shows a running export only on the scheme that is being exported", async () => {
    repository.exportEffect.mockReturnValue(new Promise(() => undefined));
    renderPage();
    await openScheme("Spark");
    runMenuRow("Export as an effect pack");
    await waitFor(() => expect(barTitle().getByRole("status")).toHaveTextContent("Exporting…"));
    await goBack();

    await openScheme("Rain");
    expect(screen.getByTestId("bar-title")).not.toHaveTextContent("Exporting…");
    fireEvent.click(within(screen.getByTestId("bar-end")).getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("button", { name: /^Export as an effect pack/ })).toBeDisabled();
    expect(screen.getByText("Exporting another scheme…")).toBeInTheDocument();
    await goBack();
    fireEvent.click(openAddSheet().getByRole("button", { name: "New effect scheme" }));
    expect(barTitle().getByRole("heading", { name: "New effect scheme" })).toBeInTheDocument();
    expect(screen.getByTestId("bar-title")).not.toHaveTextContent("Exporting…");
    await goBack();

    await openScheme("Spark");
    expect(barTitle().getByRole("status")).toHaveTextContent("Exporting…");
  });

  it("takes a scheme off the list while its delete runs, and brings it back if that fails", async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    repository.deleteEffect.mockImplementation((name: string) => (name === "Spark" ? first : second).promise);
    renderPage();
    await openScheme("Spark");
    await deleteOpenScheme();
    await waitFor(() => expect(within(view()).queryByRole("button", { name: /^Spark/ })).not.toBeInTheDocument());
    await openScheme("Rain");
    await deleteOpenScheme();
    expect(await within(view()).findByText("No effect schemes")).toBeInTheDocument();

    // The list is not loaded again yet when the first delete ends.
    repository.listEffects.mockReturnValue(new Promise(() => undefined));
    await act(async () => first.resolve());
    expect(await screen.findByText("Effect scheme deleted")).toBeInTheDocument();
    expect(within(view()).queryByRole("button", { name: /^Spark/ })).not.toBeInTheDocument();

    await act(async () => second.reject(new Error("disk is busy")));
    expect(await within(view()).findByRole("button", { name: /^Rain/ })).toBeInTheDocument();
    expect(within(view()).queryByRole("button", { name: /^Spark/ })).not.toBeInTheDocument();
  });

  it("says that loading failed instead of showing an empty list, and can try again", async () => {
    repository.listEffects.mockRejectedValueOnce(new Error("link is down"));
    renderPage();

    expect(await screen.findByText("link is down")).toBeInTheDocument();
    expect(within(view()).queryByText("No effect schemes")).not.toBeInTheDocument();
    fireEvent.click(within(view()).getByRole("button", { name: "Retry" }));
    expect(await within(view()).findByRole("button", { name: /^Rain/ })).toBeInTheDocument();
  });

  it("lists and opens schemes whose lists are missing or null", async () => {
    const { ambient_list: _ambient, audio_list: _audio, image_list: _images, ...rest } = scheme("Old");
    repository.listEffects.mockResolvedValue([{ ...rest, audio_list: null, image_audio_list: null }]);
    renderPage();

    expect(await within(view()).findByText("0 images · 0 sounds")).toBeInTheDocument();
    await openScheme("Old");
    expect(nameInput()).toHaveValue("Old");
  });

  it("saves edits again after a delete that failed", async () => {
    repository.deleteEffect.mockRejectedValue(new Error("disk is busy"));
    renderPage();
    await openScheme("Spark");
    await deleteOpenScheme();
    await screen.findByText("disk is busy");

    await openScheme("Spark");
    fireEvent.change(colorInput(), { target: { value: "#abcdef" } });
    await waitFor(() => expect(repository.saveEffect).toHaveBeenCalledTimes(1), { timeout: 2000 });
    expect(repository.saveEffect.mock.calls[0][0]).toMatchObject({ color: "#abcdef", name: "Spark" });
  });

  it("names the button that is on the screen when there are no schemes, and links to the community", async () => {
    repository.listEffects.mockResolvedValue([]);
    renderPage();

    await within(view()).findByRole("button", { name: "Add effects" });
    expect(within(view()).getByText(/"Add effects"/)).toBeInTheDocument();
    for (const link of ["Download Effects", "Upload Effect"]) {
      fireEvent.click(openAddSheet().getByRole("button", { name: link }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    }
    expect(repository.openExternal).toHaveBeenCalledTimes(2);
  });

  it("offers plugin buttons on an open scheme", async () => {
    repository.listSlots.mockResolvedValue([
      {
        actionLabel: "Tidy up",
        actionable: true,
        description: "",
        id: "tidy",
        pluginId: "demo",
        slot: "effect-header-actions",
        title: "Tidy up",
      },
    ]);
    renderPage();
    await openScheme("Rain");
    expect(await within(view()).findByRole("button", { name: "Tidy up" })).toBeInTheDocument();
  });
});
