import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CharacterPageContext } from "../../../../features/character-editor/characterContext";
import { createCharacter } from "../../../../features/character-editor/characterEditorUtils";
import { useMobileCharacterRoute } from "../../../../features/character-editor/mobile/useMobileCharacterRoute";
import type { Character } from "../../../../entities/config/types";

const mika: Character = { ...createCharacter(), id: "id-mika", name: "Mika" };
const rin: Character = { ...createCharacter(), id: "id-rin", name: "Rin" };
const legacy: Character = { ...createCharacter(), name: "Legacy" };

function pageContext(overrides: Partial<CharacterPageContext> = {}): CharacterPageContext {
  const selected = overrides.selected;
  return {
    cancelCreatingCharacter: vi.fn(),
    data: [mika, rin, legacy],
    draft: selected ?? createCharacter(),
    inCreateMode: false,
    isCreating: false,
    isLoading: false,
    selectExistingCharacter: vi.fn(),
    selected,
    selectedName: selected?.name ?? "",
    startCreatingCharacter: vi.fn(),
    ...overrides,
  } as unknown as CharacterPageContext;
}

function renderRoute(address: string, ctx: CharacterPageContext) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={["/chat", address]}>{children}</MemoryRouter>
  );
  return renderHook(
    (props: { ctx: CharacterPageContext }) => ({
      location: useLocation(),
      navigate: useNavigate(),
      route: useMobileCharacterRoute(props.ctx),
    }),
    { initialProps: { ctx }, wrapper },
  );
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useMobileCharacterRoute", () => {
  it("shows the list when the address names no character", () => {
    const ctx = pageContext({ selected: mika });
    const { result } = renderRoute("/settings/characters", ctx);
    expect(result.current.route.screen).toEqual({ kind: "list" });
    expect(ctx.selectExistingCharacter).not.toHaveBeenCalled();
  });

  it("leaves the new-character form when the address goes back to the list", () => {
    const ctx = pageContext({ inCreateMode: true, isCreating: true });
    const { result } = renderRoute("/settings/characters?character=", ctx);
    expect(result.current.route.screen).toEqual({ kind: "create" });
    expect(ctx.cancelCreatingCharacter).not.toHaveBeenCalled();

    act(() => result.current.navigate("/settings/characters"));
    expect(ctx.cancelCreatingCharacter).toHaveBeenCalledTimes(1);
    expect(result.current.route.screen).toEqual({ kind: "list" });
  });

  it.each(["/settings/characters", "/settings/characters?character=id-mika", "/settings/characters?character=nope"])(
    "keeps a new-character form that was open before the screen became narrow, with the address at %s",
    (address) => {
      const ctx = pageContext({ inCreateMode: true, isCreating: true });
      const { result } = renderRoute(address, ctx);
      expect(result.current.route.screen).toEqual({ kind: "create" });
      expect(result.current.location.search).toBe("?character=");
      expect(ctx.cancelCreatingCharacter).not.toHaveBeenCalled();
      expect(ctx.selectExistingCharacter).not.toHaveBeenCalled();
      expect(ctx.startCreatingCharacter).not.toHaveBeenCalled();
    },
  );

  it("shows the character that took the place of the form while the screen was wide", () => {
    const ctx = pageContext({ selected: rin });
    const { result } = renderRoute("/settings/characters?character=", ctx);
    expect(ctx.startCreatingCharacter).not.toHaveBeenCalled();
    expect(result.current.location.search).toBe("?character=id-rin&tab=profile");
    expect(result.current.route.screen).toEqual({ character: rin, kind: "detail" });
  });

  it("offers another try when the list could not be loaded, and then opens the character", () => {
    const failed = pageContext({ data: [], loadError: new Error("offline") });
    const { rerender, result } = renderRoute("/settings/characters?character=id-mika", failed);
    expect(result.current.route.screen).toEqual({ kind: "failed" });

    rerender({ ctx: pageContext({ data: [], isLoading: true }) });
    expect(result.current.route.screen).toEqual({ kind: "loading" });

    const loaded = pageContext({ selected: rin });
    rerender({ ctx: loaded });
    expect(loaded.selectExistingCharacter).toHaveBeenCalledWith("Mika");
    rerender({ ctx: pageContext({ selected: mika }) });
    expect(result.current.route.screen).toEqual({ character: mika, kind: "detail" });
  });

  it("puts the list in the place of an address that shows nothing", () => {
    const { result } = renderRoute("/settings/characters?character=nope", pageContext({ selected: mika }));
    act(() => result.current.route.openList());
    expect(result.current.route.screen).toEqual({ kind: "list" });
    act(() => result.current.navigate(-1));
    expect(result.current.location.pathname).toBe("/chat");
  });

  it("switches the page to the character in the address, by id, and waits for its fields", () => {
    const ctx = pageContext({ selected: mika });
    const { rerender, result } = renderRoute("/settings/characters?character=id-rin&tab=sprites", ctx);
    expect(ctx.selectExistingCharacter).toHaveBeenCalledWith("Rin");
    expect(result.current.route.screen).toEqual({ kind: "loading" });
    expect(result.current.route.tab).toBe("sprites");

    rerender({ ctx: pageContext({ selected: rin }) });
    expect(result.current.route.screen).toEqual({ character: rin, kind: "detail" });
  });

  it("finds a character without an id by its name", () => {
    const { result } = renderRoute("/settings/characters?character=Legacy", pageContext({ selected: legacy }));
    expect(result.current.route.screen).toEqual({ character: legacy, kind: "detail" });
  });

  it("says so when the address names a character that does not exist", () => {
    const loading = renderRoute("/settings/characters?character=nope", pageContext({ data: [], isLoading: true }));
    expect(loading.result.current.route.screen).toEqual({ kind: "loading" });
    loading.unmount();

    const ctx = pageContext({ selected: mika });
    const { result } = renderRoute("/settings/characters?character=nope", ctx);
    expect(result.current.route.screen).toEqual({ kind: "missing" });
    expect(ctx.selectExistingCharacter).not.toHaveBeenCalled();
  });

  it("falls back to the first tab for an unknown tab and replaces the address when the tab changes", () => {
    const { result } = renderRoute("/settings/characters?character=id-mika&tab=bogus", pageContext({ selected: mika }));
    expect(result.current.route.tab).toBe("profile");

    act(() => result.current.route.selectTab("voice"));
    expect(result.current.location.search).toBe("?character=id-mika&tab=voice");
    expect(result.current.route.tab).toBe("voice");
  });

  it("opens the empty form, then moves to the new character's own address once the page has saved it", () => {
    // A page that opens at this address has nothing selected yet.
    const starting = pageContext({ selected: mika, selectedName: "" });
    const { rerender, result } = renderRoute("/settings/characters?character=", starting);
    expect(starting.startCreatingCharacter).toHaveBeenCalledTimes(1);

    rerender({ ctx: pageContext({ inCreateMode: true, isCreating: true }) });
    expect(result.current.route.screen).toEqual({ kind: "create" });

    const saved: Character = { ...createCharacter(), id: "id-new", name: "Newcomer" };
    rerender({ ctx: pageContext({ data: [mika, rin, legacy, saved], selected: saved }) });
    expect(result.current.route.screen).toEqual({ character: saved, kind: "detail" });
    expect(result.current.location.search).toBe("?character=id-new&tab=profile");
  });

  it("keeps the open character on screen while a rename leaves the page without a selection", () => {
    vi.useFakeTimers();
    const { rerender, result } = renderRoute("/settings/characters?character=id-mika", pageContext({ selected: mika }));
    rerender({ ctx: pageContext({ selected: mika }) });
    expect(result.current.route.screen).toEqual({ character: mika, kind: "detail" });

    const drifting = pageContext({ draft: mika, selectedName: "Mika the Second" });
    rerender({ ctx: drifting });
    expect(result.current.route.screen).toEqual({ character: mika, kind: "detail" });
    expect(drifting.selectExistingCharacter).not.toHaveBeenCalled();

    // The page never found its way back: the address brings it back to the character.
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(drifting.selectExistingCharacter).toHaveBeenCalledWith("Mika");
  });

  it("returns to the list when the open character is deleted", () => {
    const { rerender, result } = renderRoute("/settings/characters?character=id-mika", pageContext({ selected: mika }));
    rerender({ ctx: pageContext({ selected: mika }) });

    rerender({ ctx: pageContext({ data: [rin, legacy], selected: rin }) });
    expect(result.current.location.pathname + result.current.location.search).toBe("/settings/characters");
    expect(result.current.route.screen).toEqual({ kind: "list" });
  });

  it("follows a character without an id to its new name", () => {
    const { rerender, result } = renderRoute(
      "/settings/characters?character=Legacy",
      pageContext({ selected: legacy }),
    );
    rerender({ ctx: pageContext({ draft: { ...legacy, name: "Renamed" }, selected: legacy }) });

    const renamed: Character = { ...legacy, name: "Renamed" };
    rerender({ ctx: pageContext({ data: [mika, rin, renamed], selected: renamed }) });
    expect(result.current.location.search).toBe("?character=Renamed&tab=profile");
  });

  it("opens characters and the new-character form as new history entries", () => {
    const { result } = renderRoute("/settings/characters", pageContext({ selected: mika }));
    act(() => result.current.route.openCharacter(rin));
    expect(result.current.location.search).toBe("?character=id-rin");
    act(() => result.current.route.openList());
    act(() => result.current.route.openNewCharacter());
    expect(result.current.location.search).toBe("?character=");
  });
});
