import { lazy, Suspense, useId, useState } from "react";
import { ArrowLeft, BookOpen, Gamepad2, MessageCircle, ScrollText } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { useIsPhoneViewport } from "../../shared/hooks/useIsPhoneViewport";
import { useI18n } from "../../shared/i18n";
import { Button } from "../../shared/ui/Button";
import { Dialog } from "../../shared/ui/Dialog";
import { TextInput } from "../../shared/ui/FormControls";
import { SegmentedRadio } from "../../shared/ui/SegmentedRadio";
import { ConversationLibrary } from "./ConversationLibrary";
import { ConversationTypeBadge } from "./ConversationTypeBadge";
import { useOptionalSessionBehaviors } from "./useOptionalSessionBehaviors";
import { useSetupLayout } from "./useSetupLayout";
import { resolveConversationTitle } from "../../entities/chat/conversationTitle";
import { useChatInitialization } from "../chat-startup/useChatInitialization";
import { ChatInitializationDialog } from "../chat-startup/ChatInitializationDialog";
import { useMobileAccessLaunch } from "../mobile-access/useMobileAccessLaunch";
import "./ChatWorkspacePage.css";

const NormalMode = lazy(() =>
  import("../template-editor/TemplateEditorPage").then(({ TemplateEditorPage }) => ({ default: TemplateEditorPage })),
);
const PluginSetupMode = lazy(() =>
  import("../template-editor/PluginSessionSetupHost").then(({ PluginSessionSetupHost }) => ({
    default: PluginSessionSetupHost,
  })),
);
const StoryMode = lazy(() =>
  import("../story-generator/StoryGeneratorPage").then(({ StoryGeneratorPage }) => ({ default: StoryGeneratorPage })),
);
const StorySettings = lazy(() =>
  import("../story-generator/StoryConversationSettings").then(({ StoryConversationSettings }) => ({
    default: StoryConversationSettings,
  })),
);
const NovelMode = lazy(() =>
  import("../novel-theater/NovelTheaterWizardPage").then(({ NovelTheaterWizardPage }) => ({
    default: NovelTheaterWizardPage,
  })),
);
const NovelSettings = lazy(() =>
  import("../novel-theater/NovelConversationSettings").then(({ NovelConversationSettings }) => ({
    default: NovelConversationSettings,
  })),
);

const MobileSetup = lazy(() =>
  import("./MobileChatSetup").then(({ MobileChatSetup }) => ({ default: MobileChatSetup })),
);

const BEHAVIOR_CHOICE_PREFIX = "behavior:";

export function ChatWorkspacePage() {
  const { t } = useI18n();
  const isPhone = useIsPhoneViewport();
  const [params, setParams] = useSearchParams();
  const pluginModesHeadingId = useId();
  const initialization = useChatInitialization();
  const mobileAccess = useMobileAccessLaunch();
  const sessionBehaviors = useOptionalSessionBehaviors();
  const conversationId = params.get("conversation") || undefined;
  const behaviorParam = (params.get("behavior") || "").trim();
  const configuring =
    params.get("tab") === "new" || Boolean(conversationId) || (!params.has("tab") && params.has("mode"));
  const modeParam = params.get("mode");
  const mode = modeParam === "story" ? "story" : modeParam === "novel" ? "novel" : "normal";
  const urlKind = params.get("kind");
  const activeKind: "normal" | "story" | "novel" = conversationId
    ? urlKind === "story"
      ? "story"
      : urlKind === "novel"
        ? "novel"
        : mode
    : mode;
  const activeBehavior =
    activeKind === "normal" && behaviorParam
      ? sessionBehaviors.find((item) => item.behaviorId === behaviorParam)
      : undefined;
  const phoneSetup = useSetupLayout(configuring ? conversationId || "new" : "") === "phone";
  const isNormalEditor = configuring && activeKind === "normal" && (isPhone || !phoneSetup);
  const workspaceClass = [
    "chat-workspace",
    isNormalEditor && "chat-workspace--normal-editor",
    configuring && !phoneSetup && "chat-workspace--wide-setup",
  ];
  const [creating, setCreating] = useState(false);
  const [createChoice, setCreateChoice] = useState<string>("normal");
  const [draftTitle, setDraftTitle] = useState("");
  const [title, setTitle] = useState("");
  const [draftKey, setDraftKey] = useState(0);
  // On the phone the finished setup screen is replaced, so the back button does not reopen it.
  const back = () => setParams({ tab: "recent" }, { replace: isPhone });
  const selectedCreateBehavior = createChoice.startsWith(BEHAVIOR_CHOICE_PREFIX)
    ? sessionBehaviors.find((item) => item.behaviorId === createChoice.slice(BEHAVIOR_CHOICE_PREFIX.length))
    : undefined;
  const createHint = selectedCreateBehavior
    ? selectedCreateBehavior.description || t("launch.sessionBehaviorHint")
    : t(`conversation.${(createChoice as "normal" | "story" | "novel") || "normal"}Hint`);
  return (
    <div className={workspaceClass.filter(Boolean).join(" ")}>
      {configuring && phoneSetup ? (
        <>
          {/* The phone's title bar has the way back; a window made wider has no such bar. */}
          {isPhone ? null : (
            <header className="conversation-setup__header">
              <Button variant="ghost" icon={<ArrowLeft aria-hidden className="button__icon" />} onClick={back}>
                {t("conversation.workspace")}
              </Button>
              <h1 className="conversation-setup__title">
                {t(conversationId ? "conversation.settings" : "conversation.new")}
              </h1>
            </header>
          )}
          <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
            <MobileSetup
              activeKind={activeKind}
              behaviorParam={behaviorParam}
              conversationId={conversationId}
              draftKey={draftKey}
              initialization={initialization}
              onLeave={back}
              onOpenChat={mobileAccess.openChat}
              onTitleChange={setTitle}
              sessionBehaviors={sessionBehaviors}
              title={title}
            />
          </Suspense>
        </>
      ) : configuring ? (
        <>
          <header className="conversation-setup__header">
            <Button variant="ghost" icon={<ArrowLeft aria-hidden className="button__icon" />} onClick={back}>
              {t("conversation.workspace")}
            </Button>
            <ConversationTypeBadge
              isPluginBehavior={Boolean(behaviorParam && activeKind === "normal")}
              kind={activeKind}
              label={behaviorParam && activeKind === "normal" ? activeBehavior?.name || behaviorParam : undefined}
            />
            {conversationId ? (
              <h1 className="conversation-setup__title">{t("conversation.settings")}</h1>
            ) : isPhone && activeKind === "novel" ? null : ( // The novel's last step asks for the name itself.
              <label className="conversation-setup__name conversation-setup__name--header">
                <span className="conversation-setup__name-label">{t("conversation.optionalTitle")}</span>
                <TextInput
                  value={title}
                  placeholder={t("conversation.titlePlaceholder")}
                  maxLength={120}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </label>
            )}
          </header>
          <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
            {conversationId && activeKind === "story" ? (
              <StorySettings key={conversationId} conversationId={conversationId} />
            ) : conversationId && activeKind === "novel" ? (
              <NovelSettings key={conversationId} conversationId={conversationId} />
            ) : activeKind === "normal" && activeBehavior?.setup?.mode === "custom_page" ? (
              <PluginSetupMode
                behavior={activeBehavior}
                key={conversationId || `${draftKey}:${behaviorParam}`}
                createOnly={!conversationId}
                conversationId={conversationId}
                conversationTitle={title}
                initialBehaviorId={behaviorParam}
                initializationService={conversationId ? undefined : initialization}
                onLaunchStarted={conversationId ? undefined : back}
                onApplied={conversationId ? undefined : mobileAccess.openChat}
              />
            ) : conversationId || activeKind === "normal" ? (
              <NormalMode
                key={conversationId || `${draftKey}:${behaviorParam}`}
                createOnly={!conversationId}
                conversationId={conversationId}
                conversationTitle={title}
                initialBehaviorId={conversationId ? undefined : behaviorParam || undefined}
                initializationService={conversationId ? undefined : initialization}
                onLaunchStarted={conversationId ? undefined : back}
                onApplied={conversationId ? undefined : mobileAccess.openChat}
              />
            ) : activeKind === "novel" ? (
              <NovelMode
                key={draftKey}
                initializationService={initialization}
                onLaunchStarted={back}
                onLaunched={mobileAccess.openChat}
                onTitleChange={setTitle}
                title={title}
              />
            ) : (
              <StoryMode key={draftKey} conversationTitle={title} />
            )}
          </Suspense>
        </>
      ) : (
        <ConversationLibrary
          onCreate={() => {
            if (isPhone) {
              // The phone has no dialog here: kind, cast and name are the three steps of one screen.
              setTitle("");
              setDraftKey((key) => key + 1);
              setParams({ tab: "new" });
              return;
            }
            setDraftTitle("");
            setCreateChoice("normal");
            setCreating(true);
          }}
          onEdit={(id, selectedKind = "normal", selectedBehaviorId = "") =>
            setParams({
              tab: "new",
              mode: selectedKind,
              conversation: id,
              kind: selectedKind,
              ...(selectedBehaviorId ? { behavior: selectedBehaviorId } : {}),
            })
          }
        />
      )}
      <ChatInitializationDialog
        error={initialization.initializationError}
        onClose={initialization.closeInitialization}
        open={initialization.initializationOpen}
        pending={initialization.initializationPending}
        task={initialization.initializationTask}
      />
      {mobileAccess.dialog}
      <Dialog
        open={creating}
        title={t("conversation.new")}
        closeLabel={t("common.close")}
        onClose={() => setCreating(false)}
        className="conversation-create-dialog"
        footer={
          <>
            <Button onClick={() => setCreating(false)}>{t("common.cancel")}</Button>
            <Button
              variant="primary"
              onClick={() => {
                setTitle(resolveConversationTitle(draftTitle));
                setDraftKey((key) => key + 1);
                if (createChoice.startsWith(BEHAVIOR_CHOICE_PREFIX)) {
                  setParams({
                    behavior: createChoice.slice(BEHAVIOR_CHOICE_PREFIX.length),
                    mode: "normal",
                    tab: "new",
                  });
                } else {
                  setParams({ tab: "new", mode: createChoice });
                }
                setCreating(false);
              }}
            >
              {t("conversation.next")}
            </Button>
          </>
        }
      >
        <label className="conversation-setup__name">
          <span>{t("conversation.optionalTitle")}</span>
          <TextInput
            value={draftTitle}
            placeholder={t("conversation.titlePlaceholder")}
            maxLength={120}
            onChange={(event) => setDraftTitle(event.target.value)}
          />
        </label>
        <fieldset className="conversation-create__types">
          <legend>{t("conversation.chooseType")}</legend>
          <SegmentedRadio<"normal" | "story" | "novel">
            ariaLabel={t("conversation.chooseType")}
            name="conversation-kind"
            onChange={setCreateChoice}
            options={[
              {
                icon: <MessageCircle aria-hidden className="segmented-radio__icon" />,
                label: t("conversation.normal"),
                value: "normal",
              },
              {
                icon: <BookOpen aria-hidden className="segmented-radio__icon" />,
                label: t("conversation.story"),
                value: "story",
              },
              {
                icon: <ScrollText aria-hidden className="segmented-radio__icon" />,
                label: t("conversation.novel"),
                value: "novel",
              },
            ]}
            value={
              createChoice.startsWith(BEHAVIOR_CHOICE_PREFIX) ? null : (createChoice as "normal" | "story" | "novel")
            }
          />
          {sessionBehaviors.length > 0 ? (
            <div aria-labelledby={pluginModesHeadingId} className="conversation-create__plugin-modes" role="radiogroup">
              <div className="conversation-create__plugin-heading" id={pluginModesHeadingId}>
                {t("conversation.pluginModes")}
              </div>
              <div className="conversation-create__plugin-grid">
                {sessionBehaviors.map((item) => {
                  const choiceValue = `${BEHAVIOR_CHOICE_PREFIX}${item.behaviorId}`;
                  const selected = createChoice === choiceValue;
                  return (
                    <label
                      className={`conversation-create__plugin-option${selected ? " is-selected" : ""}`}
                      key={item.behaviorId}
                    >
                      <input
                        checked={selected}
                        className="segmented-radio__input"
                        name="conversation-kind"
                        onChange={() => setCreateChoice(choiceValue)}
                        type="radio"
                        value={choiceValue}
                      />
                      <span className="conversation-create__plugin-surface">
                        <Gamepad2 aria-hidden className="segmented-radio__icon" />
                        <span className="conversation-create__plugin-label">{item.name}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          ) : null}
          <p className="conversation-create__hint">{createHint}</p>
        </fieldset>
      </Dialog>
    </div>
  );
}
