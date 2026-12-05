import type { PageSectionProps } from "../../../shared/ui";
import { CharacterVoiceReferencesSection } from "../CharacterVoiceReferencesSection";
import type { CharacterPageContext } from "../characterContext";

export function CharacterVoiceReferencesPanel({ ctx, id }: PageSectionProps<CharacterPageContext>) {
  return <CharacterVoiceReferencesSection ctx={ctx} id={id} />;
}
