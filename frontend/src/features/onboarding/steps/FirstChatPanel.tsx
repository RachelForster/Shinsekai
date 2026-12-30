import { ArrowUpRight, FileImage, Plug } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { isTauriDesktop } from "../../../shared/desktop/desktopApi";
import { formatCharacterDisplayName, useI18n } from "../../../shared/i18n";
import type { Character } from "../../../shared/platform/types";
import { Button } from "../../../shared/ui";
import { ChatInitializationDialog } from "../../chat-startup/ChatInitializationDialog";
import { useChatInitialization } from "../../chat-startup/useChatInitialization";
import { useMobileAccessLaunch } from "../../mobile-access/useMobileAccessLaunch";
import { QuickChatPanel } from "../../quick-chat/QuickChatPanel";
import { markOnboardingSeen } from "../onboardingState";
import { getAiCharacters, type OnboardingStepId } from "../onboardingUtils";
import "./FirstChatPanel.css";

interface FirstChatPanelProps {
  aiReady: boolean;
  backgroundCount: number;
  characters: readonly Character[];
  installedPluginCount: number;
  onJumpToStep: (step: OnboardingStepId) => void;
  onPick: (name: string) => void;
  onSentenceChange: (sentence: string) => void;
  picked: string;
  sentence: string;
}

/** The last step on a wide screen: the first sentence, and with it the first chat. */
export function FirstChatPanel({
  aiReady,
  backgroundCount,
  characters,
  installedPluginCount,
  onJumpToStep,
  onPick,
  onSentenceChange,
  picked,
  sentence,
}: FirstChatPanelProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const initialization = useChatInitialization();
  const mobileAccess = useMobileAccessLaunch();
  const people = getAiCharacters(characters);
  const partner = people.find((item) => item.name === picked) ?? people[0];

  const extras = [
    {
      body:
        installedPluginCount > 0
          ? t("onboarding.complete.checklistPluginsCount", { count: installedPluginCount })
          : t("onboarding.quick.first.pluginsBody"),
      icon: Plug,
      id: "plugins",
      title: t("onboarding.quick.first.plugins"),
    },
    {
      body:
        backgroundCount > 0
          ? t("onboarding.complete.checklistBackgroundsCount", { count: backgroundCount })
          : t("onboarding.quick.first.backgroundsBody"),
      icon: FileImage,
      id: "backgrounds",
      title: t("onboarding.quick.first.backgrounds"),
    },
  ] as const;

  return (
    <div className="onboarding-first-chat">
      <QuickChatPanel
        aiReady={aiReady}
        characters={people}
        initialization={initialization}
        onConnectAi={() => onJumpToStep("api")}
        onFindCharacter={() => onJumpToStep("characters")}
        onSelect={onPick}
        onSentenceChange={onSentenceChange}
        onStarted={markOnboardingSeen}
        openChat={async (snapshot) => {
          await mobileAccess.openChat(snapshot);
          // The chat has a window of its own; the settings window behind it is done with the guide.
          if (isTauriDesktop() && !snapshot.mobileAccess) navigate("/settings/templates");
        }}
        selected={partner?.name}
        sentence={sentence}
        title={
          partner ? t("onboarding.quick.first.title", { name: formatCharacterDisplayName(partner, t) }) : undefined
        }
      />
      <section aria-label={t("onboarding.quick.first.extras")} className="onboarding-first-chat__extras">
        <h3>{t("onboarding.quick.first.extras")}</h3>
        {extras.map(({ body, icon: Icon, id, title }) => (
          <div className="onboarding-first-chat__extra" key={id}>
            <Icon aria-hidden size={18} />
            <span>
              <strong>{title}</strong>
              <small>{body}</small>
            </span>
            <Button
              aria-label={`${t("onboarding.quick.first.open")} ${title}`}
              icon={<ArrowUpRight aria-hidden size={14} />}
              onClick={() => onJumpToStep(id)}
              variant="ghost"
            >
              {t("onboarding.quick.first.open")}
            </Button>
          </div>
        ))}
      </section>
      <ChatInitializationDialog
        error={initialization.initializationError}
        onClose={initialization.closeInitialization}
        open={initialization.initializationOpen}
        pending={initialization.initializationPending}
        task={initialization.initializationTask}
      />
      {mobileAccess.dialog}
    </div>
  );
}
