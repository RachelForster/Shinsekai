import { isDesktopOnlyFeaturesHidden } from "../../../shared/platform/runtimeTarget";
import { definePageSection, type PageSectionProps } from "../../../shared/ui";
import { CharacterVoiceSection } from "../CharacterVoiceSection";
import type { CharacterPageContext, CharacterSectionSlot } from "../characterContext";

export function CharacterVoicePanel({ ctx, id }: PageSectionProps<CharacterPageContext>) {
  return (
    <CharacterVoiceSection
      ctx={ctx}
      draft={ctx.draft}
      id={id}
      onChange={ctx.updateField}
      voiceReferenceReadOnly={ctx.voiceReferenceReadOnly}
    />
  );
}

export const pageSection = definePageSection<CharacterPageContext, CharacterSectionSlot>({
  Component: CharacterVoicePanel,
  id: "character-voice",
  isVisible: () => !isDesktopOnlyFeaturesHidden(),
  navLabelKey: "character.section.voice",
  order: 30,
  slot: "body",
});
