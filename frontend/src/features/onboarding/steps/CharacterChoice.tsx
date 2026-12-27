import { ExternalLink, FileUp, Plus } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { openExternal } from "../../../entities/files/repository";
import { useI18n } from "../../../shared/i18n";
import type { Character } from "../../../shared/platform/types";
import { Button, Mascot } from "../../../shared/ui";
import { CHARACTER_RESOURCES_URL } from "../../character-editor/characterEditorUtils";
import { CharacterCast } from "../../quick-chat/CharacterCast";
import { OnboardingPanelLayout } from "../OnboardingPanelLayout";
import { getAiCharacters } from "../onboardingUtils";
import { CHARACTER_FILE_TYPES, useCharacterImport } from "../useCharacterImport";
import "./CharacterChoice.css";

interface CharacterChoiceProps {
  characters: readonly Character[];
  onPick: (name: string) => void;
  picked: string;
}

/** The character step on a wide screen: who the first chat is with, by picture. */
export function CharacterChoice({ characters, onPick, picked }: CharacterChoiceProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const people = getAiCharacters(characters);
  const selected = people.find((item) => item.name === picked) ?? people[0];
  const importMutation = useCharacterImport((imported) => {
    const newcomer = getAiCharacters(imported)[0];
    if (newcomer) onPick(newcomer.name);
  });

  return (
    <OnboardingPanelLayout
      description={t(selected ? "onboarding.quick.characters.description" : "onboarding.quick.characters.emptyBody")}
      title={t(selected ? "onboarding.quick.characters.title" : "onboarding.quick.characters.emptyTitle")}
    >
      {selected ? (
        <CharacterCast
          characters={people}
          label={t("onboarding.quick.characters.title")}
          onPick={onPick}
          selected={selected.name}
          variant="cards"
        />
      ) : (
        <Mascot className="character-choice__mascot" mood="waiting" />
      )}
      <div className="character-choice__more" data-empty={selected ? undefined : "true"}>
        <Button
          icon={<ExternalLink aria-hidden className="button__icon" />}
          onClick={() => openExternal(CHARACTER_RESOURCES_URL)}
        >
          {t("onboarding.quick.characters.find")}
        </Button>
        <Button
          className="onboarding-file-picker-button"
          icon={<FileUp aria-hidden className="button__icon" />}
          loading={importMutation.isPending}
          variant={selected ? undefined : "primary"}
        >
          {t("onboarding.quick.characters.import")}
          <input
            accept={CHARACTER_FILE_TYPES}
            aria-label={t("onboarding.quick.characters.import")}
            multiple
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              if (files.length) importMutation.mutate(files);
              event.currentTarget.value = "";
            }}
            type="file"
          />
        </Button>
        <Button
          icon={<Plus aria-hidden className="button__icon" />}
          onClick={() => navigate("/settings/characters")}
          variant="ghost"
        >
          {t("onboarding.quick.characters.create")}
        </Button>
      </div>
    </OnboardingPanelLayout>
  );
}
