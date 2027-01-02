import { isDesktopOnlyFeaturesHidden } from "../../../shared/platform/runtimeTarget";
import { definePageSection, type PageSectionProps } from "../../../shared/ui";
import { CharacterVoiceReferencesSection } from "../CharacterVoiceReferencesSection";
import type { CharacterPageContext, CharacterSectionSlot } from "../characterContext";

export function CharacterVoiceReferencesPanel({ ctx, id }: PageSectionProps<CharacterPageContext>) {
  return <CharacterVoiceReferencesSection ctx={ctx} id={id} />;
}

export const pageSection = definePageSection<CharacterPageContext, CharacterSectionSlot>({
  Component: CharacterVoiceReferencesPanel,
  id: "character-voice-references",
  isVisible: () => !isDesktopOnlyFeaturesHidden(),
  navLabelKey: "character.voiceRefs.section",
  order: 32,
  slot: "body",
});
