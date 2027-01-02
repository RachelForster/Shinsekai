import { render, renderHook, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

import { rememberPlayer, useInitialPlayer } from "../../../features/template-editor/controllers/playerPreference";
import { PlayerCharacterFields } from "../../../features/template-editor/PlayerCharacterSettings";
import { createCharacter } from "../../../features/character-editor/characterEditorUtils";
import type { Character } from "../../../entities/config/types";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";

const persona: Character = { ...createCharacter(), id: "__self__", name: "浅羽", is_builtin: true };
const mika: Character = { ...createCharacter(), name: "Mika", sprite_prefix: "mika" };

function renderFields(props: { selected?: string; language?: "en" | "zh_CN" }) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider language={props.language ?? "en"}>
        <PlayerCharacterFields
          allowDialogue
          characters={[{ ...persona, character_setting: "Likes coffee" }, mika]}
          onAllowDialogue={vi.fn()}
          onReadSpeech={vi.fn()}
          onSelect={vi.fn()}
          readSpeech={false}
          selected={props.selected ?? ""}
        />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("player choice when nobody is picked", () => {
  it("offers no player even with a populated persona", () => {
    renderFields({});
    expect(screen.getByRole("combobox", { name: "Player character" })).toHaveTextContent("No player character");
    expect(screen.getByText(/No persona is added automatically/)).toBeInTheDocument();
  });

  it("shows the explicit none option in Chinese", () => {
    renderFields({ language: "zh_CN" });
    expect(screen.getByRole("combobox", { name: /主控人物/ })).toHaveTextContent("无");
    expect(screen.getByText(/不代入/)).toBeInTheDocument();
  });

  it("hides the empty hint with an explicit player", () => {
    renderFields({ selected: "Mika" });
    expect(screen.getByRole("combobox", { name: "Player character" })).toHaveTextContent("Mika");
    expect(screen.queryByText(/No persona is added automatically/)).not.toBeInTheDocument();
  });

  it("restores an explicitly chosen player after rename, remembers none, and skips existing chats", () => {
    const setSelected = vi.fn(),
      setPlayer = vi.fn();
    const options = {
      ready: true,
      enabled: true,
      selected: ["Mika"],
      player: "",
      characters: [{ ...persona, name: "Robin" }, mika],
      setSelected,
      setPlayer,
      setSpeech: vi.fn(),
    };
    try {
      rememberPlayer([persona, mika], persona.name);
      renderHook(() => useInitialPlayer(options));
      expect(setPlayer).toHaveBeenCalledWith("Robin");
      expect(setSelected).toHaveBeenCalledWith(["Mika", "Robin"]);
      setPlayer.mockClear();
      renderHook(() => useInitialPlayer({ ...options, enabled: false }));
      expect(setPlayer).not.toHaveBeenCalled();
      rememberPlayer(options.characters, "");
      renderHook(() => useInitialPlayer({ ...options, player: "Robin", selected: ["Mika", "Robin"] }));
      expect(setPlayer).toHaveBeenCalledWith("");
      expect(setSelected).toHaveBeenLastCalledWith(["Mika"]);
    } finally {
      localStorage.removeItem("shinsekai.new-chat.player");
    }
  });
});
