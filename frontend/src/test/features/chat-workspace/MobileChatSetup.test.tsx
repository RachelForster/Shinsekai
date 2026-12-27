import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate, useSearchParams, type NavigateFunction } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MobileChatSetup } from "../../../features/chat-workspace/MobileChatSetup";
import { I18nProvider } from "../../../shared/i18n";
import { ToastProvider } from "../../../shared/ui";
import { stubViewport } from "./viewport";

const mocks = vi.hoisted(() => ({
  guard: { runtimeLaunchDisabled: false },
  importNovel: vi.fn(),
  launch: vi.fn(),
  listNovels: vi.fn(),
  listStories: vi.fn(),
  prepareNovel: vi.fn(),
}));
vi.mock("../../../entities/novel/repository", () => ({
  deleteNovelDocument: vi.fn(),
  extractNovelCast: vi.fn(),
  getNovelDocument: async (docId: string) => novel(docId, docId === "doc-mist" ? "Mist Harbor" : "Star Deck"),
  importNovelDocument: mocks.importNovel,
  listNovelDocuments: mocks.listNovels,
  novelDocumentsQueryKey: ["novel", "documents"],
  prepareNovelLaunchPayload: mocks.prepareNovel,
}));
vi.mock("../../../entities/chat/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/chat/repository")>()),
  launchChat: mocks.launch,
}));
vi.mock("../../../entities/character/repository", () => ({
  charactersQueryKey: ["characters"],
  listCharacters: async () => [{ name: "Alice", sprites: [] }],
}));
vi.mock("../../../entities/background/repository", () => ({
  backgroundsQueryKey: ["backgrounds"],
  listBackgrounds: async () => [{ name: "Night pier" }],
}));
vi.mock("../../../entities/story/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/story/repository")>()),
  listStories: mocks.listStories,
}));
vi.mock("../../../entities/template/repository", () => ({
  dialogFormatsQueryKey: ["templates", "dialog-formats"],
  listDialogFormats: async () => [{ builtin: true, id: "json_v1", label: "JSON" }],
}));
vi.mock("../../../features/story-generator/components/StoryFeatureGate", () => ({
  StoryFeatureGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../../features/chat-startup/useChatLaunchGuard", () => ({ useChatLaunchGuard: () => mocks.guard }));
vi.mock("../../../features/chat-workspace/MobileNormalChatSetup", () => ({
  MobileNormalChatSetup: ({
    onTitleChange,
    step,
    title,
  }: {
    onTitleChange: (title: string) => void;
    step: number | string;
    title: string;
  }) => (
    <div data-testid="normal-setup">
      {`step ${step}, named "${title}"`}
      <input aria-label="Normal draft" />
      <input aria-label="Normal name" onChange={(event) => onTitleChange(event.target.value)} value={title} />
    </div>
  ),
}));

function novel(docId: string, title: string) {
  return {
    chapters: [1, 2].map((number) => ({
      chunkCount: 1,
      index: number - 1,
      pageEnd: null,
      pageStart: null,
      startChunkIndex: number - 1,
      title: `Chapter ${number}`,
    })),
    manifest: { docId, title, totalChapters: 2, totalChars: 900, totalChunks: 2 },
    sampleChunks: [],
  };
}

let address = "";
let navigate: NavigateFunction;

function SetupPage() {
  const [params] = useSearchParams();
  address = useLocation().search;
  navigate = useNavigate();
  const [title, setTitle] = useState("");
  const mode = params.get("mode");
  if (params.get("tab") === "recent") return null;
  return (
    <MobileChatSetup
      activeKind={mode === "novel" || mode === "story" ? mode : "normal"}
      behaviorParam={params.get("behavior") ?? ""}
      draftKey={0}
      initialization={
        { runChatInitialization: (run: (options: object) => unknown) => run({}) } as unknown as Parameters<
          typeof MobileChatSetup
        >[0]["initialization"]
      }
      onLeave={vi.fn()}
      onOpenChat={vi.fn()}
      onTitleChange={setTitle}
      sessionBehaviors={[]}
      title={title}
    />
  );
}

function renderSetup(search = "?tab=new") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider language="en">
        <ToastProvider>
          <MemoryRouter initialEntries={[`/settings/templates${search}`]}>
            <SetupPage />
          </MemoryRouter>
        </ToastProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
  return queryClient;
}

const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const choose = (name: RegExp) => fireEvent.click(screen.getByRole("radio", { name }));
async function pick(list: string, option: string) {
  fireEvent.click(screen.getByRole("combobox", { name: list }));
  fireEvent.click(await screen.findByRole("option", { name: option }));
}

function uploadNovel() {
  fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, {
    target: { files: [new File(["Chapter 1"], "star.txt", { type: "text/plain" })] },
  });
}

async function importNovel(title: string) {
  mocks.importNovel.mockResolvedValue(novel("doc-star", title));
  mocks.listNovels.mockResolvedValue([novel("doc-mist", "Mist Harbor"), novel("doc-star", title)]);
  uploadNovel();
  await waitFor(() => expect(screen.getByRole("radio", { name: new RegExp(title) })).toBeChecked());
}

describe("the phone's New chat flow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stubViewport(true);
    mocks.guard = { runtimeLaunchDisabled: false };
    mocks.launch.mockResolvedValue({ sessionId: "s" });
    mocks.listNovels.mockResolvedValue([novel("doc-mist", "Mist Harbor")]);
    mocks.listStories.mockResolvedValue([
      { backgrounds: [], characters: ["Alice"], storyPath: "story/harbour.json", title: "The harbour" },
    ]);
    mocks.prepareNovel.mockResolvedValue({ behaviorId: "novel_theater", characters: [], historyPath: "h" });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("goes back to choosing a book when the last step is opened without one", async () => {
    renderSetup("?tab=new&mode=novel&step=3");

    expect(await screen.findByRole("heading", { name: "Which novel?" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Start chat" })).toBeNull();
    expect(address).toBe("?tab=new&mode=novel&step=2");
  });

  it("goes back to choosing a story when the last step is opened without one", async () => {
    renderSetup("?tab=new&mode=story&step=3");

    expect(await screen.findByRole("heading", { name: "Which story?" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Start chat" })).toBeNull();
    expect(address).toBe("?tab=new&mode=story&step=2");

    fireEvent.click(await screen.findByRole("radio", { name: /The harbour/ }));
    tap("Next");
    expect(await screen.findByRole("button", { name: "Start chat" })).toBeEnabled();
    expect(address).toBe("?tab=new&mode=story&step=3");
  });

  it("starts the book that was offered first when it is accepted with Next", async () => {
    renderSetup("?tab=new&mode=novel&step=2");
    await screen.findByRole("radio", { name: /Mist Harbor/ });
    tap("Next");

    await screen.findByRole("heading", { name: "Ready to start" });
    tap("Start chat");
    await waitFor(() =>
      expect(mocks.prepareNovel).toHaveBeenCalledWith(expect.objectContaining({ docId: "doc-mist" })),
    );
    expect(mocks.launch).toHaveBeenCalledTimes(1);
  });

  it("does not start a novel while another chat runs, and says why", async () => {
    mocks.guard = { runtimeLaunchDisabled: true };
    renderSetup("?tab=new&mode=novel&step=2");
    await screen.findByRole("radio", { name: /Mist Harbor/ });
    tap("Next");

    expect(await screen.findByRole("button", { name: "Start chat" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("End the current chat to create or continue another chat.");
    tap("Start chat");
    expect(mocks.prepareNovel).not.toHaveBeenCalled();
  });

  it("keeps the chosen book, the casting and the stage options through a visit to step 1", async () => {
    renderSetup();
    choose(/Novel theater/i);
    tap("Next");
    await screen.findByRole("radio", { name: /Mist Harbor/ });
    await importNovel("Star Deck");
    tap("Add binding");
    fireEvent.change(screen.getByLabelText("Novel character 1"), { target: { value: "Captain Rowan" } });
    await pick("Local character 1", "Alice");
    tap("Next");
    await screen.findByRole("heading", { name: "Ready to start" });
    await pick("Starting chapter", "Chapter 2");
    await pick("Stage background (optional)", "Night pier");

    act(() => navigate(-1));
    act(() => navigate(-1));
    expect(screen.getByRole("heading", { name: "What kind of chat?" })).toBeVisible();
    expect(screen.getByRole("heading", { hidden: true, name: "Which novel?" })).not.toBeVisible();

    tap("Next");
    expect(screen.getByRole("radio", { name: /Star Deck/ })).toBeChecked();
    expect(screen.getByLabelText("Novel character 1")).toHaveValue("Captain Rowan");
    expect(screen.getByRole("combobox", { name: "Local character 1" })).toHaveTextContent("Alice");
    tap("Next");
    expect(await screen.findByDisplayValue("Star Deck")).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Starting chapter" })).toHaveTextContent("Chapter 2");
    expect(screen.getByRole("combobox", { name: /Stage background/ })).toHaveTextContent("Night pier");

    tap("Start chat");
    await waitFor(() =>
      expect(mocks.prepareNovel).toHaveBeenCalledWith(
        expect.objectContaining({
          backgroundName: "Night pier",
          casting: [expect.objectContaining({ sourceName: "Captain Rowan", targetCharacter: "Alice" })],
          docId: "doc-star",
          startChapterIndex: 1,
        }),
      ),
    );
  });

  it("drops the book's name when another kind of chat is chosen, but not a name the user typed", async () => {
    renderSetup("?tab=new&mode=novel&step=2");
    await screen.findByRole("radio", { name: /Mist Harbor/ });
    await importNovel("Star Deck");
    act(() => navigate("/settings/templates?tab=new&mode=novel"));
    choose(/Normal chat/);
    tap("Next");
    expect(await screen.findByTestId("normal-setup")).toHaveTextContent('named ""');

    act(() => navigate("/settings/templates?tab=new&mode=novel&step=2"));
    await importNovel("Star Deck");
    tap("Next");
    fireEvent.change(await screen.findByDisplayValue("Star Deck"), { target: { value: "My evening" } });
    act(() => navigate("/settings/templates?tab=new&mode=novel"));
    choose(/Normal chat/);
    tap("Next");
    expect(await screen.findByTestId("normal-setup")).toHaveTextContent('named "My evening"');
  });

  describe("with a book that is still being imported", () => {
    /** Opens step 2 of a novel chat and uploads a book; the import ends when the returned function is called. */
    async function startSlowImport() {
      let finish: (imported: ReturnType<typeof novel>) => void = () => undefined;
      mocks.importNovel.mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const queryClient = renderSetup("?tab=new&mode=novel&step=2");
      await screen.findByRole("radio", { name: /Mist Harbor/ });
      uploadNovel();
      await waitFor(() => expect(mocks.importNovel).toHaveBeenCalledTimes(1));
      return async () => {
        finish(novel("doc-star", "Star Deck"));
        await waitFor(() =>
          expect(queryClient.getQueryData(["novel", "documents", "doc-star"])).toMatchObject({
            manifest: { title: "Star Deck" },
          }),
        );
      };
    }

    it("offers the book's name when the import ends on step 1 of the same novel chat", async () => {
      const finishImport = await startSlowImport();
      act(() => navigate("/settings/templates?tab=new&mode=novel"));
      await finishImport();
      tap("Next");
      expect(await screen.findByRole("radio", { name: /Mist Harbor/ })).toBeVisible();
      tap("Next");
      expect(await screen.findByDisplayValue("Star Deck")).toBeVisible();
    });

    it("does not name a chat of another kind that was chosen meanwhile", async () => {
      const finishImport = await startSlowImport();
      act(() => navigate("/settings/templates?tab=new&mode=novel"));
      choose(/Normal chat/);
      tap("Next");
      expect(await screen.findByTestId("normal-setup")).toHaveTextContent('named ""');

      await finishImport();
      expect(screen.getByTestId("normal-setup")).toHaveTextContent('named ""');
    });

    it("does not replace the name typed for that other chat", async () => {
      const finishImport = await startSlowImport();
      act(() => navigate("/settings/templates?tab=new&mode=novel"));
      choose(/Normal chat/);
      tap("Next");
      fireEvent.change(await screen.findByLabelText("Normal name"), { target: { value: "My evening" } });

      await finishImport();
      expect(screen.getByLabelText("Normal name")).toHaveValue("My evening");
    });

    it("does not replace the name typed for the novel chat itself", async () => {
      const finishImport = await startSlowImport();
      tap("Next");
      fireEvent.change(await screen.findByLabelText("Theater title (optional)"), {
        target: { value: "My evening" },
      });

      await finishImport();
      expect(screen.getByLabelText("Theater title (optional)")).toHaveValue("My evening");
    });

    it("does not name the next chat when the novel chat was left", async () => {
      const finishImport = await startSlowImport();
      act(() => navigate("/settings/templates?tab=recent"));
      act(() => navigate("/settings/templates?tab=new&mode=normal&step=2"));
      expect(await screen.findByTestId("normal-setup")).toHaveTextContent('named ""');

      await finishImport();
      expect(screen.getByTestId("normal-setup")).toHaveTextContent('named ""');
    });
  });

  it("keeps a normal chat's draft through a visit to step 1", async () => {
    renderSetup();
    tap("Next");
    fireEvent.change(await screen.findByLabelText("Normal draft"), { target: { value: "Two leads" } });

    act(() => navigate(-1));
    expect(screen.getByLabelText("Normal draft")).not.toBeVisible();
    tap("Next");
    expect(screen.getByLabelText("Normal draft")).toBeVisible();
    expect(screen.getByLabelText("Normal draft")).toHaveValue("Two leads");
  });
});
