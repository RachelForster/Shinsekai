import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PenLine } from "lucide-react";

import { listStories, storyLibraryQueryKey } from "../../entities/story/repository";
import { useI18n } from "../../shared/i18n";
import { formatPlatformError } from "../../shared/platform/errors";
import { Button, TextInput } from "../../shared/ui";
import { useChatLaunchGuard } from "../chat-startup/useChatLaunchGuard";
import { StoryGeneratorPage } from "../story-generator/StoryGeneratorPage";
import { StoryFeatureGate } from "../story-generator/components/StoryFeatureGate";
import { StoryLaunchButton } from "../story-generator/components/StoryLaunchButton";
import {
  MobileSetupCard,
  MobileSetupChoice,
  MobileSetupFact,
  MobileSetupFooter,
  MobileSetupRow,
} from "./MobileSetupChrome";
import { useReturnToChoice } from "./useChatSetupSteps";
import "./MobileChatSetup.css";

export interface MobileStoryChatSetupProps {
  kindLabel: string;
  onBack: () => void;
  onNext: () => void;
  onTitleChange: (title: string) => void;
  step: 2 | 3;
  title: string;
}

/** A script chat on the phone: step 2 picks the script (or opens the workshop that writes one), step 3 names and starts. */
export function MobileStoryChatSetup({
  kindLabel,
  onBack,
  onNext,
  onTitleChange,
  step,
  title,
}: MobileStoryChatSetupProps) {
  const { t } = useI18n();
  const stories = useQuery({ queryFn: listStories, queryKey: storyLibraryQueryKey, staleTime: 0 });
  const { runtimeLaunchDisabled } = useChatLaunchGuard();
  const [storyPath, setStoryPath] = useState("");
  const [workshop, setWorkshop] = useState(false);
  const [stepError, setStepError] = useState("");
  const story = stories.data?.find((item) => item.storyPath === storyPath);

  const storyMissing = step === 3 && !storyPath;
  useReturnToChoice(storyMissing, onBack);

  if (storyMissing) return null;

  if (step === 2 && workshop) {
    return (
      <div className="chat-setup">
        <div className="chat-setup-hosted chat-setup-hosted--workshop">
          <StoryGeneratorPage />
        </div>
        <MobileSetupFooter>
          <Button
            onClick={() => {
              setWorkshop(false);
              void stories.refetch();
            }}
            variant="primary"
          >
            {t("conversation.mobile.done")}
          </Button>
        </MobileSetupFooter>
      </div>
    );
  }

  if (step === 2) {
    return (
      <div className="chat-setup">
        <h2 className="chat-setup__title">{t("conversation.mobile.storyTitle")}</h2>
        <div className="chat-setup-hosted">
          <StoryFeatureGate>
            {stories.isPending ? (
              <p className="chat-setup__status" role="status">
                {t("story.library.loading")}
              </p>
            ) : null}
            {stories.isError ? (
              <>
                <p className="chat-setup__status" role="alert">
                  {formatPlatformError(stories.error, t)}
                </p>
                <Button onClick={() => void stories.refetch()}>{t("common.retry")}</Button>
              </>
            ) : null}
            {stories.data?.length === 0 ? <p className="chat-setup__empty">{t("story.library.empty")}</p> : null}
            {stories.data?.length ? (
              <div aria-label={t("story.library")} className="chat-setup__choices" role="radiogroup">
                {stories.data.map((item) => (
                  <MobileSetupChoice
                    checked={item.storyPath === storyPath}
                    description={item.characters.join(" · ") || t("story.library.characters")}
                    key={item.storyPath}
                    label={item.title}
                    onSelect={() => {
                      setStoryPath(item.storyPath);
                      setStepError("");
                    }}
                  />
                ))}
              </div>
            ) : null}
            <MobileSetupCard>
              <MobileSetupRow
                icon={<PenLine />}
                label={t("conversation.mobile.storyWorkshop")}
                onClick={() => setWorkshop(true)}
              />
            </MobileSetupCard>
          </StoryFeatureGate>
        </div>
        <MobileSetupFooter error={stepError} onBack={onBack}>
          <Button
            onClick={() => {
              if (!story) {
                setStepError(t("conversation.mobile.storyRequired"));
                return;
              }
              onNext();
            }}
            variant="primary"
          >
            {t("conversation.next")}
          </Button>
        </MobileSetupFooter>
      </div>
    );
  }

  return (
    <div className="chat-setup">
      <h2 className="chat-setup__title">{t("conversation.mobile.readyTitle")}</h2>
      <label className="chat-setup-field">
        <span className="chat-setup-field__label">{t("conversation.title")}</span>
        <TextInput
          maxLength={120}
          onChange={(event) => onTitleChange(event.target.value)}
          placeholder={t("conversation.titlePlaceholder")}
          value={title}
        />
      </label>
      <MobileSetupCard>
        <MobileSetupFact label={t("conversation.mobile.factKind")} value={kindLabel} />
        <MobileSetupFact label={t("conversation.mobile.factStory")} value={story?.title || "—"} />
        <MobileSetupFact label={t("conversation.mobile.factCast")} value={story?.characters.join(" · ") || "—"} />
      </MobileSetupCard>
      <MobileSetupFooter
        error={
          !story ? t("conversation.mobile.storyRequired") : runtimeLaunchDisabled ? t("conversation.activeHint") : ""
        }
        onBack={onBack}
      >
        <StoryLaunchButton
          conversationTitle={title}
          disabled={!story || runtimeLaunchDisabled}
          key={storyPath}
          label={t("conversation.mobile.start")}
          storyPath={storyPath}
        />
      </MobileSetupFooter>
    </div>
  );
}
