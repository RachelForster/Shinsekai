import { definePageSection, type PageSectionProps } from "../../../shared/ui";
import { ModelStateEditor } from "../ModelStateEditor";
import type { CharacterPageContext, CharacterSectionSlot } from "../characterContext";
import { MODEL_SECTION_ID } from "../controllers/useCharacterBusyLeases";

export function CharacterModelStatePanel({ ctx }: PageSectionProps<CharacterPageContext>) {
  return (
    <ModelStateEditor
      beginBusy={() => ctx.beginSectionBusy(MODEL_SECTION_ID)}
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
