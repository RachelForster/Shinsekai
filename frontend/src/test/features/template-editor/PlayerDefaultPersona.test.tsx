import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

import { PlayerCharacterFields } from "../../../features/template-editor/PlayerCharacterSettings";
import { createCharacter } from "../../../features/character-editor/characterEditorUtils";
import type { Character } from "../../../entities/config/types";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";

const persona: Character = { ...createCharacter(), id: "__self__", name: "浅羽", is_builtin: true };
const mika: Character = { ...createCharacter(), name: "Mika", sprite_prefix: "mika" };

function renderFields(props: { defaultPersona?: Character; selected?: string; language?: "en" | "zh_CN" }) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider language={props.language ?? "en"}>
        <PlayerCharacterFields
          allowDialogue
          characters={[persona, mika]}
          defaultPersona={props.defaultPersona}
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
  it("names the persona the AI takes you for and says it will not speak for you", () => {
    renderFields({ defaultPersona: { ...persona, character_setting: "Likes coffee" } });
    expect(screen.getByRole("combobox", { name: "Player character" })).toHaveTextContent("Default: 浅羽");
    expect(screen.getByText(/does not speak for you/)).toBeInTheDocument();
  });

  it("points out an empty persona", () => {
    renderFields({ defaultPersona: persona, language: "zh_CN" });
    expect(screen.getByRole("combobox", { name: /主控人物/ })).toHaveTextContent("默认：浅羽");
    expect(screen.getByText(/还没有写设定/)).toBeInTheDocument();
  });

  it("keeps the old wording where the persona text is not used", () => {
    renderFields({});
    expect(screen.getByRole("combobox", { name: "Player character" })).toHaveTextContent("No player character");
    expect(screen.queryByText(/does not speak for you/)).not.toBeInTheDocument();
  });

  it("drops the hint once a character is picked", () => {
    renderFields({ defaultPersona: { ...persona, character_setting: "Likes coffee" }, selected: "Mika" });
    expect(screen.queryByText(/does not speak for you/)).not.toBeInTheDocument();
  });
});
