import { lazy, Suspense, useCallback, useId, useState } from "react";
import { ArrowLeft, BookOpen, Gamepad2, LayoutList, MessageCircle, ScrollText } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import type { ConversationSummary } from "../../shared/platform/types";
import { useI18n } from "../../shared/i18n";
import { Button } from "../../shared/ui/Button";
import { Dialog } from "../../shared/ui/Dialog";
import { TextInput } from "../../shared/ui/FormControls";
import { SegmentedRadio } from "../../shared/ui/SegmentedRadio";
import { SegmentedTabs } from "../../shared/ui/SegmentedTabs";
import { ConversationLibrary } from "./ConversationLibrary";
import { ConversationTypeBadge } from "./ConversationTypeBadge";
import { useOptionalSessionBehaviors } from "./useOptionalSessionBehaviors";
import { resolveConversationTitle } from "../../entities/chat/conversationTitle";
import { useChatInitialization } from "../chat-startup/useChatInitialization";
import { ChatInitializationDialog } from "../chat-startup/ChatInitializationDialog";
import { useMobileAccessLaunch } from "../mobile-access/useMobileAccessLaunch";
import "./ChatWorkspacePage.css";

const InstantMessageView = lazy(() =>
  import("../instant-message").then(({ InstantMessageView }) => ({ default: InstantMessageView })),
);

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

const BEHAVIOR_CHOICE_PREFIX = "behavior:";

export function ChatWorkspacePage() {
  const { t } = useI18n();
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
  const mode: "normal" | "story" | "novel" =
    modeParam === "story" ? "story" : modeParam === "novel" ? "novel" : "normal";
  const urlKind = params.get("kind");
  const activeKind: ConversationSummary["kind"] = conversationId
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
  const isNormalEditor = configuring && activeKind === "normal";
  const workspaceTab: "recent" | "im" = params.get("tab") === "im" ? "im" : "recent";
  const isInstantMessage = !configuring && workspaceTab === "im";
  const autoOpenImCreate = workspaceTab === "im" && params.get("createIm") === "1";
  const initialImCreateTitle = params.get("createTitle") || "";
  const consumeAutoImCreate = useCallback(() => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("createIm");
        next.delete("createTitle");
        return next;
      },
      { replace: true },
    );
  }, [setParams]);
  const [creating, setCreating] = useState(false);
  const [createChoice, setCreateChoice] = useState<string>("normal");
  const [draftTitle, setDraftTitle] = useState("");
  const [title, setTitle] = useState("");
  const [draftKey, setDraftKey] = useState(0);
  const back = () => setParams({ tab: "recent" });
  const openCreateDialog = () => {
    setDraftTitle("");
    setCreateChoice("normal");
    setCreating(true);
  };
  const openEditConversation = (
    id: string,
    selectedKind: ConversationSummary["kind"] = "normal",
    selectedBehaviorId = "",
  ) =>
    setParams({
      tab: "new",
      mode: selectedKind,
      conversation: id,
      kind: selectedKind,
      ...(selectedBehaviorId ? { behavior: selectedBehaviorId } : {}),
    });
  const selectedCreateBehavior = createChoice.startsWith(BEHAVIOR_CHOICE_PREFIX)
    ? sessionBehaviors.find((item) => item.behaviorId === createChoice.slice(BEHAVIOR_CHOICE_PREFIX.length))
    : undefined;
  const createHint = selectedCreateBehavior
    ? selectedCreateBehavior.description || t("launch.sessionBehaviorHint")
    : t(`conversation.${(createChoice as ConversationSummary["kind"]) || "normal"}Hint`);
  const renderWorkspaceTabs = () => (
    <SegmentedTabs<"recent" | "im">
      ariaLabel={t("im.tab.ariaLabel")}
      className="chat-workspace__tabs"
      idPrefix="chat-workspace-tab"
      items={[
        { icon: <LayoutList aria-hidden size={14} />, id: "recent", label: t("im.tab.chats") },
        { icon: <MessageCircle aria-hidden size={14} />, id: "im", label: t("im.tab.instantMessage") },
      ]}
      onChange={(nextTab) => setParams(nextTab === "im" ? { tab: "im" } : { tab: "recent" })}
      value={workspaceTab}
    />
  );
  const isLibraryView = !configuring && workspaceTab === "recent";
  return (
    <div
      className={`chat-workspace${isNormalEditor ? " chat-workspace--normal-editor" : ""}${isInstantMessage ? " chat-workspace--instant-message" : ""}${isLibraryView ? " chat-workspace--library" : ""}`}
    >
      {configuring ? (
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
            ) : (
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
                conversationTitle={title}
                initializationService={initialization}
                onLaunchStarted={back}
                onLaunched={mobileAccess.openChat}
              />
            ) : (
              <StoryMode key={draftKey} conversationTitle={title} />
            )}
          </Suspense>
        </>
      ) : workspaceTab === "im" ? (
        <div
          aria-labelledby="chat-workspace-tab-im"
          className="chat-workspace__im-panel"
          id="chat-workspace-tab-panel-im"
          role="tabpanel"
        >
          <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
            <InstantMessageView
              autoOpenCreate={autoOpenImCreate}
              initialCreateTitle={initialImCreateTitle}
              onCloseTab={back}
              onConsumeAutoCreate={consumeAutoImCreate}
              workspaceSwitcher={renderWorkspaceTabs()}
            />
          </Suspense>
        </div>
      ) : (
        <div aria-labelledby="chat-workspace-tab-recent" id="chat-workspace-tab-panel-recent" role="tabpanel">
          <ConversationLibrary
            headerAccessory={renderWorkspaceTabs()}
            onCreate={openCreateDialog}
            onEdit={openEditConversation}
          />
        </div>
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
          <SegmentedRadio<ConversationSummary["kind"]>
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
              createChoice.startsWith(BEHAVIOR_CHOICE_PREFIX) ? null : (createChoice as ConversationSummary["kind"])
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
