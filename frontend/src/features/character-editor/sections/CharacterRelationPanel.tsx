import { definePageSection, type PageSectionProps } from "../../../shared/ui";
import { CharacterRelationSection } from "../../character-relation/view/CharacterRelationSection";
import type { CharacterPageContext, CharacterSectionSlot } from "../characterContext";

export function CharacterRelationPanel({ ctx }: PageSectionProps<CharacterPageContext>) {
  return (
    <CharacterRelationSection
      key={ctx.currentCharacterName || "new"}
      primary={ctx.isSavedCharacter ? ctx.currentCharacterName : ""}
    />
  );
}

export const pageSection = definePageSection<CharacterPageContext, CharacterSectionSlot>({
  Component: CharacterRelationPanel,
  id: "character-relations",
  navLabelKey: "relation.title",
  order: 60,
  slot: "body",
});
