import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Character } from "../../../../entities/config/types";
import { CharacterEditorPage } from "../../../../features/character-editor/CharacterEditorPage";
import { I18nProvider } from "../../../../shared/i18n";
import { sampleConfig } from "../../../../shared/platform/sampleData";
import type { CharacterRelationGraph } from "../../../../shared/platform/types";
import { ToastProvider } from "../../../../shared/ui";
import { stubViewport } from "../../chat-workspace/viewport";
import { characterRow, createCharacterServer, pendingReply, type CharacterServer } from "../characterPageServer";

const repository = vi.hoisted(() => ({
  characterDeletionGuard: vi.fn(),
  getMem0Status: vi.fn(),
  importCharacters: vi.fn(),
  listCharacterMemories: vi.fn(),
  listCharacters: vi.fn(),
  saveCharacter: vi.fn(),
  saveSpriteVoiceText: vi.fn(),
}));
const relations = vi.hoisted(() => ({ applyCharacterRelationChanges: vi.fn(), getCharacterRelationGraph: vi.fn() }));
const native = vi.hoisted(() => ({ onBackButtonPress: vi.fn() }));

vi.mock("../../../../entities/character/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../entities/character/repository")>()),
  ...repository,
}));
vi.mock("../../../../entities/character-relation/repository", () => ({
  relationQueryKey: ["character-relations"],
  ...relations,
}));
vi.mock("../../../../entities/config/repository", () => ({
  configQueryKey: ["config"],
  getAppConfig: async () => structuredClone(sampleConfig),
}));
vi.mock("../../../../features/character-relation/view/CharacterGraphView", () => ({ CharacterGraphView: () => null }));
vi.mock("@tauri-apps/api/app", () => ({ onBackButtonPress: native.onBackButtonPress }));
vi.mock("../../../../shared/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../shared/ui")>()),
  PathPickerDialog: ({ onSelectMany, open }: { onSelectMany?: (paths: string[]) => void; open: boolean }) =>
    open ? (
      <button onClick={() => onSelectMany?.(["D:/packs/sora.char"])} type="button">
        Pick the package
      </button>
    ) : null,
}));

const LIST = "/settings/characters";
let server: CharacterServer;
let viewport: ReturnType<typeof stubViewport>;

function renderPage(address: string, shape: "phone" | "wide" = "phone") {
  viewport = stubViewport(shape === "phone");
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });
  const route = { address: "", navigate: (() => undefined) as NavigateFunction };
  function Route() {
    const location = useLocation();
    route.address = location.pathname + location.search;
    route.navigate = useNavigate();
    return null;
  }
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <I18nProvider language="en">
          <MemoryRouter initialEntries={["/chat", address]}>
            <div id="mobile-top-bar-title-slot" />
            <div id="mobile-top-bar-end-slot" />
            <Route />
            <CharacterEditorPage />
          </MemoryRouter>
        </I18nProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return route;
}

const setting = () => screen.getByLabelText("Character setting") as HTMLTextAreaElement;
const nameField = () => screen.getByLabelText("Character name") as HTMLInputElement;
const card = (name: string) => within(screen.getByRole("list", { name: "Characters" })).getByText(name);

async function waitForAutosave() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 750)));
}

beforeEach(() => {
  localStorage.removeItem("shinsekai.character-editor.last");
  vi.resetAllMocks();
  server = createCharacterServer(characterRow("Mika"), characterRow("Rin"));
  repository.characterDeletionGuard.mockResolvedValue({ locked: false, ok: true });
  repository.getMem0Status.mockResolvedValue({ status: "ready" });
  repository.listCharacterMemories.mockResolvedValue({ count: 0, memories: [] });
  repository.listCharacters.mockImplementation(async () => server.list());
  repository.saveCharacter.mockImplementation(async (character: Character, originalName?: string) =>
    server.save(character, originalName),
  );
  relations.getCharacterRelationGraph.mockImplementation(
    async (owner: string): Promise<CharacterRelationGraph> => ({
      edges: [],
      nodes: ["Mika", "Rin"].map((key) => ({ key, name: key })) as CharacterRelationGraph["nodes"],
      owner,
    }),
  );
  native.onBackButtonPress.mockResolvedValue({ unregister: async () => undefined });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("turning the phone while a new character is filled in", () => {
  it("keeps the form that was started on the wide page, in both directions", async () => {
    const route = renderPage(LIST, "wide");
    await waitFor(() => expect(nameField()).toHaveValue("Mika"));
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    fireEvent.change(nameField(), { target: { value: "Sora" } });
    fireEvent.change(setting(), { target: { value: "Typed before turning." } });

    viewport.turnTo("phone");
    await waitFor(() => expect(route.address).toBe(`${LIST}?character=`));
    expect(screen.getByRole("heading", { name: "New character" })).toBeInTheDocument();
    expect(nameField()).toHaveValue("Sora");
    expect(setting()).toHaveValue("Typed before turning.");

    viewport.turnTo("wide");
    expect(nameField()).toHaveValue("Sora");
    expect(setting()).toHaveValue("Typed before turning.");
  });

  it("shows the character that was saved on the wide page instead of an empty form", async () => {
    const route = renderPage(`${LIST}?character=`);
    await waitFor(() => expect(nameField()).toHaveValue(""));
    fireEvent.change(nameField(), { target: { value: "Sora" } });

    viewport.turnTo("wide");
    fireEvent.click(await screen.findByRole("button", { name: "Create" }));
    await waitFor(() => expect(repository.saveCharacter).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Current character" })).toHaveTextContent("Sora"));

    viewport.turnTo("phone");
    await waitFor(() => expect(route.address).toContain("?character=id-sora"));
    expect(await screen.findByRole("heading", { name: "Sora" })).toBeInTheDocument();
    expect(nameField()).toHaveValue("Sora");
  });
});

describe("the character list on the phone", () => {
  it("does not send an older draft back after the list has brought a newer character", async () => {
    const route = renderPage(`${LIST}?character=id-mika`);
    await waitFor(() => expect(setting()).toHaveValue("About Mika."));
    server.change("Mika", { character_setting: "Rewritten on the computer." });

    act(() => route.navigate(LIST));
    await screen.findByRole("list", { name: "Characters" });
    await waitForAutosave();
    expect(repository.saveCharacter).not.toHaveBeenCalled();
    expect(server.row("Mika").character_setting).toBe("Rewritten on the computer.");

    fireEvent.click(card("Mika"));
    await waitFor(() => expect(setting()).toHaveValue("Rewritten on the computer."));
  });

  it("leaves the character that was opened during an import on screen, with what is typed there", async () => {
    const route = renderPage(LIST);
    await screen.findByRole("list", { name: "Characters" });
    const reply = pendingReply<void>();
    repository.importCharacters.mockImplementation(async () => {
      await reply.promise;
      return [server.save(characterRow("Sora"))];
    });
    fireEvent.click(screen.getByRole("button", { name: "Add character" }));
    fireEvent.click(screen.getByRole("button", { name: /Import a character package/ }));
    fireEvent.click(screen.getByRole("button", { name: "Pick the package" }));
    await waitFor(() => expect(repository.importCharacters).toHaveBeenCalledOnce());

    // The very character that was selected when the import began.
    fireEvent.click(card("Mika"));
    await waitFor(() => expect(setting()).toHaveValue("About Mika."));
    fireEvent.change(setting(), { target: { value: "Typed during the import." } });
    await act(async () => reply.resolve());
    expect(screen.queryByText("Loading characters")).not.toBeInTheDocument();
    expect(setting()).toHaveValue("Typed during the import.");

    await waitForAutosave();
    expect(route.address).toBe(`${LIST}?character=id-mika`);
    expect(setting()).toHaveValue("Typed during the import.");
    expect(server.row("Mika").character_setting).toBe("Typed during the import.");
    act(() => route.navigate(LIST));
    expect(await screen.findByText("Sora")).toBeInTheDocument();
  });

  it("shows the guide of an imported card only on that card's character", async () => {
    const route = renderPage(LIST);
    await screen.findByRole("list", { name: "Characters" });
    const reply = pendingReply<void>();
    repository.importCharacters.mockImplementation(async () => {
      await reply.promise;
      return [{ ...server.save(characterRow("Sora")), import_meta: {} }];
    });
    fireEvent.click(screen.getByRole("button", { name: "Add character" }));
    fireEvent.click(screen.getByRole("button", { name: /Import a character package/ }));
    fireEvent.click(screen.getByRole("button", { name: "Pick the package" }));
    fireEvent.click(card("Mika"));
    await waitFor(() => expect(nameField()).toHaveValue("Mika"));
    await act(async () => reply.resolve());
    const guide = () => document.querySelector(".character-import-guide");
    expect(guide()).toBeNull();

    act(() => route.navigate(LIST));
    fireEvent.click(await screen.findByText("Sora"));
    await waitFor(() => expect(nameField()).toHaveValue("Sora"));
    expect(guide()).not.toBeNull();
  });

  it("offers another try when a character's address opens without a connection", async () => {
    repository.listCharacters.mockRejectedValueOnce(new Error("The computer is offline"));
    renderPage(`${LIST}?character=id-rin`);

    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(screen.getByText("The computer is offline")).toBeInTheDocument();
    expect(screen.queryByText("Character not found")).not.toBeInTheDocument();

    fireEvent.click(retry);
    expect(await screen.findByRole("heading", { name: "Rin" })).toBeInTheDocument();
    await waitFor(() => expect(nameField()).toHaveValue("Rin"));
  });
});

describe("a sprite that is edited on the phone", () => {
  it.each([
    [
      "the Android back button closes it",
      () => native.onBackButtonPress.mock.calls.at(-1)?.[0]({ canGoBack: true }) as void,
    ],
    ["the browser goes back to the list", (navigate: NavigateFunction) => navigate(LIST)],
  ])("saves its voice line when %s", async (_what, goBack) => {
    vi.stubGlobal("ShinsekaiAndroid", { isAvailable: () => true, setPageClosesOnBack: vi.fn() });
    const [first, second] = characterRow("Mika").sprites;
    server.change("Mika", { sprites: [{ ...first, voice_path: "1.wav", voice_type: "reference" }, second] });
    repository.saveSpriteVoiceText.mockImplementation(async (name: string, _index: number, voice_text: string) =>
      server.change(name, { sprites: [{ ...server.row(name).sprites[0], voice_text }, second] }),
    );
    const route = renderPage(`${LIST}?character=id-mika&tab=sprites`);
    fireEvent.click(await screen.findByRole("button", { name: /mika happy/ }));
    const sprite = within(screen.getByRole("dialog"));
    // The dialog takes the focus for itself a moment after it has opened.
    await waitFor(() => expect(sprite.getByRole("button", { name: "Close" })).toHaveFocus());
    const line = sprite.getByRole("textbox", { name: /Voice text/ });
    act(() => line.focus());
    fireEvent.change(line, { target: { value: "Good morning." } });
    await waitFor(() => expect(native.onBackButtonPress).toHaveBeenCalled());
    expect(repository.saveSpriteVoiceText).not.toHaveBeenCalled();

    act(() => goBack(route.navigate));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(server.row("Mika").sprites[0].voice_text).toBe("Good morning."));
  });
});

describe("relation rows that are not saved", () => {
  const question = () => screen.queryByRole("dialog", { name: "Leave without saving?" });
  const relationField = () => screen.getByRole("textbox", { name: "Relationship 1", hidden: true });

  async function editRelation() {
    const route = renderPage(LIST);
    fireEvent.click(await screen.findByText("Mika"));
    await waitFor(() => expect(route.address).toBe(`${LIST}?character=id-mika`));
    fireEvent.click(await screen.findByRole("tab", { name: "Relations" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add relationship" }));
    expect(screen.queryByText("Relations not saved")).not.toBeInTheDocument();
    fireEvent.change(relationField(), { target: { value: "Best friends" } });
    expect(await screen.findByText("Relations not saved")).toBeInTheDocument();
    return route;
  }

  it("asks before going back to the list, and keeps the rows when the user stays", async () => {
    const route = await editRelation();
    act(() => route.navigate(-1));
    expect(question()).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(question()).not.toBeInTheDocument();
    expect(route.address).toContain("character=id-mika");
    expect(relationField()).toHaveValue("Best friends");

    act(() => route.navigate(LIST, { replace: true }));
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    await waitFor(() => expect(route.address).toBe(LIST));
    // Nothing is held back any more.
    act(() => route.navigate("/chat"));
    expect(route.address).toBe("/chat");
  });

  it("does not ask between the character's own tabs", async () => {
    const route = await editRelation();
    fireEvent.click(screen.getByRole("tab", { name: "Voice" }));
    expect(question()).not.toBeInTheDocument();
    expect(route.address).toContain("tab=voice");
    expect(relationField()).toHaveValue("Best friends");
  });

  it("asks before the sprite workshop takes the place of the page", async () => {
    await editRelation();
    fireEvent.click(screen.getByRole("tab", { name: "Sprites" }));
    fireEvent.click(screen.getByRole("button", { name: "Sprite actions" }));
    fireEvent.click(screen.getByRole("button", { name: /Generate sprites/ }));
    expect(question()).toBeInTheDocument();
    expect(relationField()).toHaveValue("Best friends");
  });

  it("does not ask once the rows are saved", async () => {
    const route = await editRelation();
    relations.applyCharacterRelationChanges.mockResolvedValue({
      edges: [{ relation: "Best friends", source: "Mika", target: "Rin", temperature: 0 }],
      nodes: [
        { key: "Mika", name: "Mika" },
        { key: "Rin", name: "Rin" },
      ],
      owner: "Mika",
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Target 1" }), { target: { value: "Rin" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByText("Relations not saved")).not.toBeInTheDocument());

    act(() => route.navigate(-1));
    expect(question()).not.toBeInTheDocument();
    expect(route.address).toBe(LIST);
  });

  it("asks when the Android back button is pressed", async () => {
    vi.stubGlobal("ShinsekaiAndroid", { isAvailable: () => true, setPageClosesOnBack: vi.fn() });
    const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    await editRelation();
    await waitFor(() => expect(native.onBackButtonPress).toHaveBeenCalled());

    act(() => native.onBackButtonPress.mock.calls.at(-1)?.[0]({ canGoBack: true }));
    expect(question()).toBeInTheDocument();
    expect(back).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    expect(back).toHaveBeenCalledOnce();
    back.mockRestore();
  });
});
