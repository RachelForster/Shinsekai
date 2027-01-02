import type { CSSProperties } from "react";

import { useI18n } from "../../../shared/i18n";
import { getCharacterDisplayName } from "../../../shared/playerCharacterOptions";
import { definePageSection, type PageSectionProps } from "../../../shared/ui";
import { CharacterConfigDialog } from "../CharacterConfigDialog";
import type { TemplateEditorContext, TemplateSectionSlot } from "../templateContext";
import { TemplateSummaryBar } from "./TemplateSummaryBar";

export function TemplateCharactersSection({ ctx }: PageSectionProps<TemplateEditorContext>) {
  const { t } = useI18n();
  const { allowPlayerCharacter, maxCount, minCount } = ctx.setup.characterConstraints;
  const override = ctx.setup.blockOverridesById.get("characters");
  const countHint =
    minCount > 0 && maxCount !== null
      ? t("template.characters.countRange", { max: maxCount, min: minCount })
      : minCount > 0
        ? t("template.characters.minCount", { min: minCount })
        : maxCount !== null
          ? t("template.characters.maxCount", { max: maxCount })
          : "";

  return (
    <>
      <TemplateSummaryBar
        badges={
          <>
            {countHint ? <span className="template-summary-pill">{countHint}</span> : null}
            {ctx.showRoleSummary ? <span className="template-summary-pill">{ctx.roleSummaryText}</span> : null}
          </>
        }
        editAriaLabel={t("template.bar.editCharacters")}
        onEdit={ctx.openCharacterDialog}
        sectionId="characters"
        title={override?.title || t("template.field.characters")}
      >
        {ctx.selectedCharacters.length === 0 ? (
          <span className="template-summary-bar__empty">{t("template.bar.charactersEmpty")}</span>
        ) : (
          <div className="template-summary-chips" role="list">
            {ctx.selectedCharacters.map((name) => {
              const character = ctx.characterByName.get(name);
              const isPlayer = name === ctx.effectivePlayerCharacter;
              return (
                <span
                  className={`template-summary-chip${!character ? " is-unavailable" : ""}`}
                  key={name}
                  role="listitem"
                  style={
                    {
                      "--template-character-color": character?.color || "#5b8def",
                    } as CSSProperties
                  }
                >
                  <span aria-hidden className="template-character-card__dot" />
                  <span className="template-summary-chip__name">
                    {character ? getCharacterDisplayName(character) : t("template.character.unavailable", { name })}
                  </span>
                  {isPlayer ? (
                    <span className="template-summary-chip__badge">{t("template.bar.playerBadge")}</span>
                  ) : null}
                </span>
              );
            })}
          </div>
        )}
      </TemplateSummaryBar>

      <CharacterConfigDialog
        allowPlayerCharacter={allowPlayerCharacter}
        allowPlayerDialogue={ctx.allowPlayerDialogue}
        characterPromptMode={ctx.characterPromptMode}
        characters={ctx.characters}
        error={ctx.characterDialogError}
        onClose={() => ctx.setCharacterDialogOpen(false)}
        onConfirm={ctx.confirmCharacterConfig}
        open={ctx.characterDialogOpen}
        pending={ctx.ensureBriefsPending}
        playerCharacter={ctx.effectivePlayerCharacter}
        primaryCharacters={ctx.primaryCharacters}
        readPlayerSpeech={ctx.readPlayerSpeech}
        selectedCharacters={ctx.selectedCharacters}
      />
    </>
  );
}

export const pageSection = definePageSection<TemplateEditorContext, TemplateSectionSlot>({
  Component: TemplateCharactersSection,
  id: "characters",
  order: 10,
  slot: "main",
});
