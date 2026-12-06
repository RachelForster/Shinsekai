import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, ExternalLink, FileUp, Info, Play, Sparkles } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { openExternal } from "../../../entities/files/repository";
import { charactersQueryKey, importCharacters, listCharacters } from "../../../entities/character/repository";
import { formatCharacterDisplayName, useI18n } from "../../../shared/i18n";
import { Button, EmptyState, QueryErrorState, useToast } from "../../../shared/ui";
import { CHARACTER_RESOURCES_URL } from "../../character-editor/characterEditorUtils";
import { ExistingList, OnboardingPanelLayout } from "../OnboardingPanelLayout";
import { getAiCharacters } from "../onboardingUtils";

interface CharacterSetupPanelProps {
  onOpenStagePreview?: () => void;
}

export function CharacterSetupPanel({ onOpenStagePreview }: CharacterSetupPanelProps = {}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const charactersQuery = useQuery({ queryFn: listCharacters, queryKey: charactersQueryKey });

  const importMutation = useMutation({
    mutationFn: (files: File[]) => importCharacters(files),
    onError(error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : "",
        title: t("onboarding.toastFailed"),
      });
    },
    onSuccess(imported) {
      void queryClient.invalidateQueries({ queryKey: charactersQueryKey });
      showToast({
        kind: "success",
        message: t("onboarding.characters.importedCount", { count: imported.length }),
        title: t("onboarding.characters.imported"),
      });
    },
  });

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

  const aiCharacters = getAiCharacters(charactersQuery.data ?? []);

  return (
    <OnboardingPanelLayout
      description={t("onboarding.characters.description")}
      done={aiCharacters.length > 0}
      title={t("onboarding.characters.title")}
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
              accept=".char,.cha"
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

      {onOpenStagePreview ? (
        <div className="onboarding-resource-note onboarding-resource-note--with-action">
          <Sparkles aria-hidden size={18} />
          <span>{t("onboarding.characters.starterReadyHint")}</span>
          <Button
            className="onboarding-compact-button"
            icon={<Play aria-hidden size={14} />}
            onClick={onOpenStagePreview}
            variant="primary"
          >
            {t("onboarding.actions.previewStage")}
          </Button>
        </div>
      ) : null}

      <div className="onboarding-resource-note onboarding-resource-note--with-action">
        <Info aria-hidden size={18} />
        <span>{t("onboarding.characters.selfPersonaHint")}</span>
        <Button
          className="onboarding-compact-button"
          icon={<ArrowUpRight aria-hidden size={14} />}
          onClick={() => navigate("/settings/characters")}
          variant="ghost"
        >
          {t("onboarding.actions.openCharactersPage")}
        </Button>
      </div>
    </OnboardingPanelLayout>
  );
}
