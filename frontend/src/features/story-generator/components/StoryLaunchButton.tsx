import { useState } from "react";

import { useI18n } from "../../../shared/i18n";
import { Button } from "../../../shared/ui";
import { useStoryLaunch, type StoryLaunchRequest } from "../state/useStoryLaunch";

/** Starts a story and shows its progress and failure; keep it mounted until the launch has settled. */
export function StoryLaunchButton({
  disabled = false,
  label,
  ...request
}: StoryLaunchRequest & {
  disabled?: boolean;
  label?: string;
}) {
  const { t } = useI18n();
  const story = useStoryLaunch();
  const [error, setError] = useState("");
  const launch = async () => {
    if (!request.storyPath || story.blocked) return;
    setError("");
    try {
      await story.launch(request);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };
  return (
    <>
      <Button
        variant="primary"
        type="button"
        disabled={disabled || !request.storyPath || story.blocked}
        onClick={() => void launch()}
      >
        {story.pending ? t("story.launch.starting") : (label ?? t("story.launch.action"))}
      </Button>
      {error && (
        <p className="story-generator-error" role="alert">
          {error}
        </p>
      )}
      {story.dialogs}
    </>
  );
}
