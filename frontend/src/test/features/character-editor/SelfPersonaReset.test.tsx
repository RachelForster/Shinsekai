import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Character } from "../../../entities/config/types";
import { CharacterBasicSection } from "../../../features/character-editor/CharacterBasicSection";
import { createCharacter } from "../../../features/character-editor/characterEditorUtils";
import { useSelfPersonaReset } from "../../../features/character-editor/controllers/useSelfPersonaReset";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { ToastProvider } from "../../../shared/ui";

const mockReset = vi.fn();
vi.mock("../../../entities/character/repository", () => ({ resetSelfPersona: () => mockReset() }));

const persona: Character = {
  ...createCharacter(),
  id: "__self__",
  name: "浅羽",
  sprite_prefix: "me",
  is_builtin: true,
  pinned: true,
  undeletable: true,
};
const preset: Character = { ...createCharacter(), id: "__self__", name: "自设", sprite_prefix: "__self__" };

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <I18nProvider language="en">{children}</I18nProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

function setup(initialBusy = false) {
  const discard = vi.fn().mockResolvedValue(undefined);
  const onReset = vi.fn();
  const release = vi.fn();
  const beginSectionBusy = vi.fn(() => ({ release, settled: Promise.resolve() }));
  const hook = renderHook(
    ({ busy }) =>
      useSelfPersonaReset({
        beginSectionBusy,
        busy,
        discardAutoSaveRef: { current: discard },
        onReset,
        selected: persona,
        whenSavesEnd: async () => {},
      }),
    { initialProps: { busy: initialBusy }, wrapper },
  );
  return { beginSectionBusy, discard, hook, onReset, release };
}

describe("restoring the built-in persona", () => {
  beforeEach(() => {
    mockReset.mockReset();
  });

  it("offers restore instead of delete and keeps the folder editable", () => {
    const onResetPersona = vi.fn();
    render(
      <I18nProvider language="en">
        <CharacterBasicSection
          colorPickerValue="#ffffff"
          draft={persona}
          nameError=""
          onChange={vi.fn()}
          onColorInputRef={vi.fn()}
          onDelete={vi.fn()}
          onPickColor={vi.fn()}
          onPronunciationTextChange={vi.fn()}
          onResetPersona={onResetPersona}
          pronunciationText=""
        />
      </I18nProvider>,
    );
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Upload directory name (ASCII)")).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Restore defaults" }));
    expect(onResetPersona).toHaveBeenCalledTimes(1);
  });

  it("asks first, drops pending edits, and hands back the preset with the former name", async () => {
    mockReset.mockResolvedValue({ character: preset, filesRemain: false });
    const { discard, hook, onReset } = setup();

    act(() => hook.result.current.request());
    expect(hook.result.current.open).toBe(true);
    expect(mockReset).not.toHaveBeenCalled();
    act(() => hook.result.current.confirm());

    await waitFor(() => expect(onReset).toHaveBeenCalledWith(preset, "浅羽"));
    expect(discard).toHaveBeenCalledWith("__self__");
    expect(hook.result.current.open).toBe(false);
  });

  it("waits for a running upload, then holds the section itself", async () => {
    mockReset.mockResolvedValue({ character: preset, filesRemain: false });
    const { beginSectionBusy, hook, onReset, release } = setup(true);
    act(() => hook.result.current.request());
    expect(hook.result.current.pending).toBe(true);
    act(() => hook.result.current.confirm());
    expect(beginSectionBusy).not.toHaveBeenCalled();

    hook.rerender({ busy: false });
    expect(hook.result.current.pending).toBe(false);
    act(() => hook.result.current.confirm());
    await waitFor(() => expect(onReset).toHaveBeenCalledTimes(1));
    expect(beginSectionBusy).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(release).toHaveBeenCalledTimes(1));
    expect(mockReset).toHaveBeenCalledTimes(1);
  });

  it("can be cancelled without touching anything", () => {
    const { hook } = setup();
    act(() => hook.result.current.request());
    act(() => hook.result.current.cancel());
    expect(hook.result.current.open).toBe(false);
    expect(mockReset).not.toHaveBeenCalled();
  });

  it("stays open and says so when the reset fails", async () => {
    mockReset.mockRejectedValue(new Error("disk full"));
    const { hook, onReset } = setup();
    act(() => hook.result.current.request());
    act(() => hook.result.current.confirm());

    await waitFor(() => expect(hook.result.current.pending).toBe(false));
    await waitFor(() => expect(mockReset).toHaveBeenCalled());
    expect(onReset).not.toHaveBeenCalled();
    expect(hook.result.current.open).toBe(true);
  });
});
