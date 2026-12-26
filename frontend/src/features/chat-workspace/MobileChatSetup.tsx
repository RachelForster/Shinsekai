import { lazy, Suspense, useRef, useState } from "react";

import { useI18n } from "../../shared/i18n";
import type { ChatSnapshot, PluginSessionBehaviorContribution } from "../../shared/platform/types";
import { TextInput } from "../../shared/ui";
import type { ChatInitializationService } from "../chat-startup/useChatInitialization";
import { MobileChatKindStep, sameChatKind, type ChatKind, type ChatKindChoice } from "./MobileChatKindStep";
import { MobileSetupProgress } from "./MobileSetupChrome";
import { useChatSetupSteps } from "./useChatSetupSteps";
import "./MobileChatSetup.css";

const NormalSetup = lazy(() =>
  import("./MobileNormalChatSetup").then(({ MobileNormalChatSetup }) => ({ default: MobileNormalChatSetup })),
);
const StorySetup = lazy(() =>
  import("./MobileStoryChatSetup").then(({ MobileStoryChatSetup }) => ({ default: MobileStoryChatSetup })),
);
const NovelSetup = lazy(() =>
  import("./MobileNovelChatSetup").then(({ MobileNovelChatSetup }) => ({ default: MobileNovelChatSetup })),
);
const PluginSetup = lazy(() =>
  import("../template-editor/PluginSessionSetupHost").then(({ PluginSessionSetupHost }) => ({
    default: PluginSessionSetupHost,
  })),
);
const StorySettings = lazy(() =>
  import("../story-generator/StoryConversationSettings").then(({ StoryConversationSettings }) => ({
    default: StoryConversationSettings,
  })),
);
const NovelSettings = lazy(() =>
  import("../novel-theater/NovelConversationSettings").then(({ NovelConversationSettings }) => ({
    default: NovelConversationSettings,
  })),
);

export interface MobileChatSetupProps {
  activeKind: ChatKind;
  behaviorParam: string;
  conversationId?: string;
  draftKey: number;
  initialization: ChatInitializationService;
  /** Back to the list of chats. */
  onLeave: () => void;
  onOpenChat: (snapshot: ChatSnapshot) => Promise<void> | void;
  onTitleChange: (title: string) => void;
  sessionBehaviors: PluginSessionBehaviorContribution[];
  title: string;
}

/**
 * The phone's "New chat" flow (kind, then who and what, then name and start) and, for an existing chat,
 * its settings on one screen with the save button fixed at the bottom.
 */
export function MobileChatSetup(props: MobileChatSetupProps) {
  return props.conversationId ? (
    <ExistingChatSettings {...props} conversationId={props.conversationId} />
  ) : (
    <NewChatSteps {...props} />
  );
}

function SetupLoading() {
  const { t } = useI18n();
  return (
    <p className="chat-setup__status" role="status">
      {t("common.loading")}
    </p>
  );
}

function ExistingChatSettings({
  activeKind,
  behaviorParam,
  conversationId,
  onLeave,
  onTitleChange,
  sessionBehaviors,
  title,
}: MobileChatSetupProps & { conversationId: string }) {
  const behavior = sessionBehaviors.find((item) => item.behaviorId === behaviorParam);

  return (
    <Suspense fallback={<SetupLoading />}>
      {activeKind === "story" ? (
        <div className="chat-setup chat-setup-hosted chat-setup-hosted--settings">
          <StorySettings conversationId={conversationId} key={conversationId} />
        </div>
      ) : activeKind === "novel" ? (
        <div className="chat-setup chat-setup-hosted chat-setup-hosted--settings">
          <NovelSettings conversationId={conversationId} key={conversationId} />
        </div>
      ) : behavior?.setup?.mode === "custom_page" ? (
        <div className="chat-setup chat-setup-hosted chat-setup-hosted--settings">
          <PluginSetup
            behavior={behavior}
            conversationId={conversationId}
            conversationTitle={title}
            initialBehaviorId={behaviorParam}
            key={conversationId}
          />
        </div>
      ) : (
        <NormalSetup
          editorProps={{ conversationId, conversationTitle: title }}
          key={conversationId}
          kindLabel=""
          onBack={onLeave}
          onNext={onLeave}
          onTitleChange={onTitleChange}
          step="edit"
          title={title}
        />
      )}
    </Suspense>
  );
}

function NewChatSteps({
  activeKind,
  behaviorParam,
  draftKey,
  initialization,
  onLeave,
  onOpenChat,
  onTitleChange,
  sessionBehaviors,
  title,
}: MobileChatSetupProps) {
  const { t } = useI18n();
  const steps = useChatSetupSteps();
  const { step } = steps;
  const addressed: ChatKindChoice = { behaviorId: activeKind === "normal" ? behaviorParam : "", kind: activeKind };
  const [choice, setChoice] = useState(addressed);
  // Step 1 has no kind in its address, and what was chosen in steps 2 and 3 lives in their screens. So those stay
  // mounted, hidden, until a chat of another kind takes their place.
  const [opened, setOpened] = useState<ChatKindChoice | null>(null);
  if (step > 1 && !(opened && sameChatKind(opened, addressed))) setOpened(addressed);
  const shown = step > 1 ? addressed : opened;
  const behavior = shown ? sessionBehaviors.find((item) => item.behaviorId === shown.behaviorId) : undefined;
  const customPage = behavior?.setup?.mode === "custom_page";
  const suggestedTitle = useRef("");

  const chooseKind = () => {
    if (opened && !sameChatKind(opened, choice) && title && title === suggestedTitle.current) {
      // The name came from a book that the new kind of chat has nothing to do with.
      onTitleChange("");
    }
    steps.goTo(2, { behavior: choice.behaviorId || undefined, mode: choice.kind });
  };
  const suggestTitle = (suggestion: string) => {
    suggestedTitle.current = suggestion;
    onTitleChange(suggestion);
  };
  const stepProps = shown && {
    kindLabel: behavior?.name || shown.behaviorId || t(`conversation.${shown.kind}`),
    onBack: steps.back,
    onNext: () => steps.goTo(3),
    onTitleChange,
    step: step === 3 ? (3 as const) : (2 as const),
    title,
  };

  return (
    <>
      {step === 1 ? (
        <MobileChatKindStep
          choice={choice}
          onChange={setChoice}
          onNext={chooseKind}
          sessionBehaviors={sessionBehaviors}
        />
      ) : null}
      {stepProps ? (
        <div hidden={step === 1}>
          {step > 1 ? <MobileSetupProgress step={customPage ? 2 : step} total={customPage ? 2 : 3} /> : null}
          <Suspense fallback={<SetupLoading />}>
            {customPage && behavior ? (
              <div className="chat-setup chat-setup-hosted chat-setup-hosted--settings">
                <label className="chat-setup-field">
                  <span className="chat-setup-field__label">{t("conversation.title")}</span>
                  <TextInput
                    maxLength={120}
                    onChange={(event) => onTitleChange(event.target.value)}
                    placeholder={t("conversation.titlePlaceholder")}
                    value={title}
                  />
                </label>
                <PluginSetup
                  behavior={behavior}
                  conversationTitle={title}
                  createOnly
                  initialBehaviorId={behavior.behaviorId}
                  initializationService={initialization}
                  key={`${draftKey}:${behavior.behaviorId}`}
                  onApplied={onOpenChat}
                  onLaunchStarted={onLeave}
                />
              </div>
            ) : shown?.kind === "novel" ? (
              <NovelSetup
                {...stepProps}
                initializationService={initialization}
                key={draftKey}
                onLaunched={onOpenChat}
                onLaunchStarted={onLeave}
                onTitleSuggest={suggestTitle}
              />
            ) : shown?.kind === "story" ? (
              <StorySetup {...stepProps} key={draftKey} />
            ) : (
              <NormalSetup
                {...stepProps}
                editorProps={{
                  conversationTitle: title,
                  createOnly: true,
                  initialBehaviorId: shown?.behaviorId || undefined,
                  initializationService: initialization,
                  onApplied: onOpenChat,
                  onLaunchStarted: onLeave,
                }}
                key={`${draftKey}:${shown?.behaviorId ?? ""}`}
              />
            )}
          </Suspense>
        </div>
      ) : null}
    </>
  );
}
