import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { chatRuntimeStatusQueryKey } from "../../../entities/chat/repository";
import { NovelTheaterWizardPage } from "../../../features/novel-theater/NovelTheaterWizardPage";
import { I18nProvider } from "../../../shared/i18n";

const mocks = vi.hoisted(() => ({
  listNovelDocuments: vi.fn(),
  importNovelDocument: vi.fn(),
  getNovelDocument: vi.fn(),
  deleteNovelDocument: vi.fn(),
  extractNovelCast: vi.fn(),
  prepareNovelLaunchPayload: vi.fn(),
  listCharacters: vi.fn(),
  listBackgrounds: vi.fn(),
  listDialogFormats: vi.fn(),
  launchChat: vi.fn(),
}));

vi.mock("../../../entities/novel/repository", () => ({
  novelDocumentsQueryKey: ["novel", "documents"],
  listNovelDocuments: mocks.listNovelDocuments,
  importNovelDocument: mocks.importNovelDocument,
  getNovelDocument: mocks.getNovelDocument,
  deleteNovelDocument: mocks.deleteNovelDocument,
  extractNovelCast: mocks.extractNovelCast,
  prepareNovelLaunchPayload: mocks.prepareNovelLaunchPayload,
}));

vi.mock("../../../entities/character/repository", () => ({
  charactersQueryKey: ["characters"],
  listCharacters: mocks.listCharacters,
}));

vi.mock("../../../entities/background/repository", () => ({
  backgroundsQueryKey: ["backgrounds"],
  listBackgrounds: mocks.listBackgrounds,
}));

vi.mock("../../../entities/chat/repository", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getChatRuntimeStatus: async () => ({ state: "idle" }),
  launchChat: mocks.launchChat,
}));

vi.mock("../../../entities/template/repository", () => ({
  dialogFormatsQueryKey: ["templates", "dialog-formats"],
  listDialogFormats: mocks.listDialogFormats,
}));

interface WizardProps {
  onLaunchStarted?: () => void;
  onLaunched?: () => void;
}

/** The page around the wizard, whose header names the new chat as well. */
function WizardWithHeader(props: WizardProps) {
  const [title, setTitle] = useState("");
  const [open, setOpen] = useState(true);
  return (
    <>
      <button onClick={() => setOpen(!open)} type="button">
        Leave the wizard
      </button>
      <input aria-label="Name in the header" onChange={(event) => setTitle(event.target.value)} value={title} />
      {open ? <NovelTheaterWizardPage {...props} onTitleChange={setTitle} title={title} /> : null}
    </>
  );
}

function renderWizard(props: WizardProps = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <I18nProvider language="en">
        <WizardWithHeader {...props} />
      </I18nProvider>
    </QueryClientProvider>,
  );
  return client;
}

const sampleDoc = {
  manifest: {
    docId: "doc-abc",
    title: "Mist Harbor",
    sourceFormat: "txt",
    sourceFilename: "mist.txt",
    totalChars: 2400,
    totalChunks: 4,
    totalChapters: 2,
    createdAtMs: 1000,
    pageCount: null,
    chunkConfig: { maxChars: 1400 },
  },
  chapters: [
    { index: 0, title: "Chapter 1 Dawn", startChunkIndex: 0, chunkCount: 2, pageStart: null, pageEnd: null },
    { index: 1, title: "Chapter 2 Noon", startChunkIndex: 2, chunkCount: 2, pageStart: null, pageEnd: null },
  ],
  sampleChunks: [],
};

describe("NovelTheaterWizardPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listNovelDocuments.mockResolvedValue([sampleDoc]);
    mocks.getNovelDocument.mockResolvedValue(sampleDoc);
    mocks.listCharacters.mockResolvedValue([{ name: "Alice", sprites: [] }]);
    mocks.listBackgrounds.mockResolvedValue([{ name: "Harbor" }]);
    mocks.listDialogFormats.mockResolvedValue([
      { id: "json_v1", label: "JSON", builtin: true },
      { id: "xml_v1", label: "XML / HTML Tags", builtin: true },
      { id: "renpy_v1", label: "Ren'Py Script DSL", builtin: true },
    ]);
    mocks.launchChat.mockResolvedValue({ chatProcessRunning: true, sessionId: "sess-1" });
    mocks.prepareNovelLaunchPayload.mockResolvedValue({
      behaviorId: "novel_theater",
      novelDocId: "doc-abc",
      characters: [],
      backgroundName: "",
      historyPath: "h/novel-1.json",
      templateId: "",
    });
  });

  it("imports TXT documents, extracts cast, and binds characters", async () => {
    mocks.listNovelDocuments.mockResolvedValueOnce([]).mockResolvedValue([sampleDoc]);
    mocks.importNovelDocument.mockResolvedValue(sampleDoc);
    mocks.extractNovelCast.mockResolvedValue({
      docId: "doc-abc",
      characters: [
        {
          name: "Alice",
          aliases: ["Miss A"],
          role: "protagonist",
          description: "Lead traveler",
          isFirstPerson: false,
          suggestedCharacter: "Alice",
        },
      ],
      availableCharacters: [{ name: "Alice", brief: "" }],
    });

    renderWizard();
    expect(await screen.findByText(/No imported novels yet/i)).toBeVisible();

    const fileInput = screen.getByLabelText("Upload TXT / PDF novel");
    const file = new File(["Chapter 1 Dawn\nHello"], "mist.txt", { type: "text/plain" });
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => expect(mocks.importNovelDocument).toHaveBeenCalledWith(file));
    expect(await screen.findByText("Chapter 1 Dawn")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(await screen.findByRole("button", { name: "AI extract cast" }));

    await waitFor(() => expect(mocks.extractNovelCast).toHaveBeenCalledWith("doc-abc"));
    expect(await screen.findByLabelText("Novel character 1")).toHaveValue("Alice");
    expect(screen.getByRole("combobox", { name: "Local character 1" })).toHaveTextContent("Alice");

    // Naming mode defaults to "actor", offers a ? help tooltip, and can switch to "story"
    const actorRadio = screen.getByRole("radio", { name: "Use actor names" });
    const storyRadio = screen.getByRole("radio", { name: "Keep novel names" });
    expect(actorRadio).toBeChecked();
    expect(storyRadio).not.toBeChecked();

    const helpButton = screen.getByRole("button", { name: "About character naming modes" });
    const tooltipId = helpButton.getAttribute("aria-describedby") ?? "";
    expect(tooltipId).toBeTruthy();
    const tooltip = document.getElementById(tooltipId);
    expect(tooltip).toHaveAttribute("role", "tooltip");
    expect(tooltip).toHaveTextContent(/Use actor names:/i);
    fireEvent.click(helpButton);
    expect(helpButton).toHaveAttribute("aria-expanded", "true");

    // Duplicate local target warning appears when two rows share a local character in actor mode
    fireEvent.click(screen.getByRole("button", { name: "Add binding" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Local character 2" }));
    fireEvent.click(await screen.findByRole("option", { name: "Alice" }));
    expect(screen.getByRole("note")).toHaveTextContent(/share the same local character/i);

    fireEvent.click(storyRadio);
    expect(storyRadio).toBeChecked();
    expect(screen.queryByRole("note")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Start Novel Theater" }));
    await waitFor(() =>
      expect(mocks.prepareNovelLaunchPayload).toHaveBeenCalledWith(
        expect.objectContaining({
          docId: "doc-abc",
          nameMode: "story",
        }),
      ),
    );
  });

  it("supports one-click skip-casting pure dialogue launch", async () => {
    const onLaunched = vi.fn();
    const client = renderWizard({ onLaunched });

    expect(await screen.findByText("Mist Harbor")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    fireEvent.click(await screen.findByRole("button", { name: "Skip casting & start now" }));

    await waitFor(() =>
      expect(mocks.prepareNovelLaunchPayload).toHaveBeenCalledWith(
        expect.objectContaining({
          docId: "doc-abc",
          casting: [],
        }),
      ),
    );
    await waitFor(() => expect(mocks.launchChat).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onLaunched).toHaveBeenCalledTimes(1));
    // The list of chats reads this to offer the chat that runs.
    expect(client.getQueryData(chatRuntimeStatusQueryKey)).toMatchObject({ state: "running" });
  });

  it("lets step 3 choose outputFormat and forwards it in prepareNovelLaunchPayload", async () => {
    renderWizard();

    expect(await screen.findByText("Mist Harbor")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(await screen.findByRole("button", { name: "Skip casting (pure dialogue)" }));

    const formatSelect = await screen.findByRole("combobox", { name: "Output format" });
    expect(formatSelect).toHaveTextContent("JSON");
    fireEvent.click(formatSelect);
    fireEvent.click(await screen.findByRole("option", { name: "XML / HTML Tags" }));

    fireEvent.click(screen.getByRole("button", { name: "Start Novel Theater" }));
    await waitFor(() =>
      expect(mocks.prepareNovelLaunchPayload).toHaveBeenCalledWith(
        expect.objectContaining({
          docId: "doc-abc",
          outputFormat: "xml_v1",
        }),
      ),
    );
  });

  it("uses the name typed in the page's header after the wizard has opened", async () => {
    renderWizard();
    expect(await screen.findByText("Mist Harbor")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Name in the header"), { target: { value: "Evening reading" } });

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(await screen.findByRole("button", { name: "Skip casting (pure dialogue)" }));
    const theaterTitle = await screen.findByLabelText("Theater title (optional)");
    expect(theaterTitle).toHaveValue("Evening reading");
    fireEvent.change(theaterTitle, { target: { value: "Harbor nights" } });
    expect(screen.getByLabelText("Name in the header")).toHaveValue("Harbor nights");

    fireEvent.click(screen.getByRole("button", { name: "Start Novel Theater" }));
    await waitFor(() =>
      expect(mocks.prepareNovelLaunchPayload).toHaveBeenCalledWith(
        expect.objectContaining({ conversationTitle: "Harbor nights" }),
      ),
    );
  });

  it("names an unnamed chat after an imported book, but not once the wizard has been left", async () => {
    let finish: (doc: typeof sampleDoc) => void = () => {};
    mocks.importNovelDocument.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const file = new File(["Chapter 1 Dawn"], "mist.txt", { type: "text/plain" });
    const importBook = async () => {
      mocks.importNovelDocument.mockClear();
      fireEvent.change(await screen.findByLabelText("Upload TXT / PDF novel"), { target: { files: [file] } });
      await waitFor(() => expect(mocks.importNovelDocument).toHaveBeenCalled());
    };
    const name = () => screen.getByLabelText("Name in the header");

    renderWizard();
    await importBook();
    fireEvent.click(screen.getByRole("button", { name: "Leave the wizard" }));
    await act(async () => finish(sampleDoc));
    expect(name()).toHaveValue("");

    fireEvent.click(screen.getByRole("button", { name: "Leave the wizard" }));
    await importBook();
    await act(async () => finish(sampleDoc));
    await waitFor(() => expect(name()).toHaveValue("Mist Harbor"));
  });
});
