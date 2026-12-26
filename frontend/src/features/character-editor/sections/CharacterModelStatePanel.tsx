import { definePageSection, type PageSectionProps } from "../../../shared/ui";
import { ModelStateEditor } from "../ModelStateEditor";
import type { CharacterPageContext, CharacterSectionSlot } from "../characterContext";

export function CharacterModelStatePanel({ ctx }: PageSectionProps<CharacterPageContext>) {
  return (
    <ModelStateEditor
      beginBusy={() => ctx.beginSectionBusy("character-model-state")}
      character={ctx.draft}
      onChange={ctx.patchDraft}
      onSaved={ctx.syncModelStateCharacter}
    />
  );
}

export const pageSection = definePageSection<CharacterPageContext, CharacterSectionSlot>({
  Component: CharacterModelStatePanel,
  id: "character-model-state",
  order: 35,
  slot: "body",
});
