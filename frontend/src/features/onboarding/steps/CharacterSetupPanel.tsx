import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ExternalLink, FileUp, Info } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { openExternal } from "../../../entities/files/repository";
import { charactersQueryKey, listCharacters } from "../../../entities/character/repository";
import { useIsPhoneViewport } from "../../../shared/hooks/useIsPhoneViewport";
import { formatCharacterDisplayName, useI18n } from "../../../shared/i18n";
import { Button, EmptyState, QueryErrorState } from "../../../shared/ui";
import { CHARACTER_RESOURCES_URL } from "../../character-editor/characterEditorUtils";
import { ExistingList, OnboardingPanelLayout } from "../OnboardingPanelLayout";
import { getAiCharacters } from "../onboardingUtils";
import { CHARACTER_FILE_TYPES, useCharacterImport } from "../useCharacterImport";
import { CharacterChoice } from "./CharacterChoice";

interface CharacterSetupPanelProps {
  onPick?: (name: string) => void;
  picked?: string;
}

const ignorePick = () => {};

export function CharacterSetupPanel({ onPick = ignorePick, picked = "" }: CharacterSetupPanelProps) {
  const { t } = useI18n();
  const isPhone = useIsPhoneViewport();
  const navigate = useNavigate();
  const charactersQuery = useQuery({ queryFn: listCharacters, queryKey: charactersQueryKey });

  const importMutation = useCharacterImport();

  if (charactersQuery.isLoading) {
    return <EmptyState title={t("onboarding.common.loading")} />;
  }

  if (charactersQuery.isError) {
    return (
      <QueryErrorState
        error={charactersQuery.error}
        onRetry={() => void charactersQuery.refetch()}
        retryLabel={t("onboarding.actions.retry")}
        title={t("onboarding.toastFailed")}
      />
    );
  }

  if (!isPhone) {
    return <CharacterChoice characters={charactersQuery.data ?? []} onPick={onPick} picked={picked} />;
  }

  const aiCharacters = getAiCharacters(charactersQuery.data ?? []);

  return (
    <OnboardingPanelLayout
      description={t("onboarding.mobile.characters.description")}
      done={aiCharacters.length > 0}
      title={t("onboarding.mobile.characters.title")}
    >
      <div className="onboarding-resource-steps">
        <section className="onboarding-resource-step">
          <span className="onboarding-resource-step__index">1</span>
          <div className="onboarding-resource-step__body">
            <h3>{t("onboarding.characters.resourceLink")}</h3>
            <p>{t("onboarding.characters.resourceBody")}</p>
          </div>
          <Button
            className="onboarding-compact-button"
            icon={<ExternalLink aria-hidden size={14} />}
            onClick={() => openExternal(CHARACTER_RESOURCES_URL)}
            variant="ghost"
          >
            {t("onboarding.characters.resourceLink")}
          </Button>
        </section>

        <section className="onboarding-resource-step">
          <span className="onboarding-resource-step__index">2</span>
          <div className="onboarding-resource-step__body">
            <h3>{t("onboarding.characters.importTitle")}</h3>
            <p>{t("onboarding.characters.importHint")}</p>
            <ExistingList
              emptyLabel={t("onboarding.characters.empty")}
              items={aiCharacters.map((item) => formatCharacterDisplayName(item, t))}
            />
          </div>
          <Button
            className="onboarding-compact-button onboarding-file-picker-button"
            icon={<FileUp aria-hidden size={14} />}
            loading={importMutation.isPending}
            variant="primary"
          >
            {t("onboarding.actions.import")}
            <input
              accept={CHARACTER_FILE_TYPES}
              multiple
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                if (files.length) {
                  importMutation.mutate(files);
                }
                event.currentTarget.value = "";
              }}
              type="file"
            />
          </Button>
        </section>
      </div>

      <div className="onboarding-resource-note onboarding-resource-note--with-action">
        <Info aria-hidden size={18} />
        <span>{t("onboarding.mobile.characters.createBody")}</span>
        <Button
          className="onboarding-compact-button"
          icon={<ArrowUpRight aria-hidden size={14} />}
          onClick={() => navigate("/settings/characters")}
          variant="ghost"
        >
          {t("onboarding.mobile.characters.create")}
        </Button>
      </div>
    </OnboardingPanelLayout>
  );
}
