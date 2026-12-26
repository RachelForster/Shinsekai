import { isTauriDesktop } from "../../shared/desktop/desktopApi";
import { useSearchParams } from "react-router-dom";
import { runPluginSlotContribution, listPluginSlotContributions } from "../../entities/plugin/repository";
import { type MouseEvent as ReactMouseEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { BookOpen, Pencil, Settings, Trash2 } from "lucide-react";
import { VnExportDialog } from "../chat-stage/replay/VnExportDialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { charactersQueryKey, listCharacters } from "../../entities/character/repository";
import {
  chatQueryKey,
  conversationsQueryKey,
  getChatRuntimeStatus,
  launchChat,
  listConversations,
  prepareConversation,
  renameConversation,
  deleteConversation,
} from "../../entities/chat/repository";
import { Portrait, resolveSpritePortraitCrop } from "../../shared/components/Portrait";
import { isRemoteBridgeLive } from "../../shared/platform/platform";
import type { ConversationSummary } from "../../shared/platform/types";
import { ConversationTypeBadge } from "./ConversationTypeBadge";
import { ActiveConversationPanel } from "./ActiveConversationPanel";
import { useI18n } from "../../shared/i18n";
import { Button, Dialog, IconButton, Switch, TextInput } from "../../shared/ui";
import { useMobileAccessPreference } from "../mobile-access/useMobileAccessPreference";
import { useMobileAccessLaunch } from "../mobile-access/useMobileAccessLaunch";
import { ChatInitializationDialog } from "../chat-startup/ChatInitializationDialog";
import { useChatInitialization } from "../chat-startup/useChatInitialization";
import { useChatLaunchGuard } from "../chat-startup/useChatLaunchGuard";
import { StoryLaunchButton } from "../story-generator/components/StoryLaunchButton";
import { PluginSlot } from "../../shared/plugin/PluginSlot";
import "./ConversationLibrary.css";

export function ConversationLibrary({
  headerAccessory,
  onCreate,
  onEdit,
}: {
  headerAccessory?: ReactNode;
  onCreate: () => void;
  onEdit: (id: string, kind?: ConversationSummary["kind"], behaviorId?: string) => void;
}) {
  const { t, language } = useI18n();
  const client = useQueryClient();
  const [mobileAccessEnabled, setMobileAccessEnabled] = useMobileAccessPreference();
  const mobileAccess = useMobileAccessLaunch();
  const mobileAccessHintId = useId();
  const init = useChatInitialization();
  const guard = useChatLaunchGuard();
  const { runtimeLaunchDisabled, runtimeClosing, runtimeState, updateRuntimeStatusFromSnapshot } = guard;
  const conversations = useQuery({
    queryKey: conversationsQueryKey,
    queryFn: listConversations,
    refetchOnWindowFocus: () => isRemoteBridgeLive(),
    staleTime: 0,
  });
  const listedForState = useRef(runtimeState);
  useEffect(() => {
    // A chat started or ended, possibly on the computer this phone is connected to: the list changed with it.
    if (listedForState.current && runtimeState && listedForState.current !== runtimeState) {
      void client.invalidateQueries({ queryKey: conversationsQueryKey });
    }
    if (runtimeState) listedForState.current = runtimeState;
  }, [client, runtimeState]);
  const isEmpty = conversations.isSuccess && !conversations.data.length;
  const characters = useQuery({ queryKey: charactersQueryKey, queryFn: listCharacters });
  const [editing, setEditing] = useState<ConversationSummary | null>(null);
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);
  const [exporting, setExporting] = useState<{ id: string; title: string } | null>(null);
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const date = new Intl.DateTimeFormat(language.replace("_", "-"), { dateStyle: "medium", timeStyle: "short" });
  const launch = async (id: string) => {
    if (runtimeClosing || init.initializationPending) return;
    setError("");
    try {
      const snapshot = await init.runChatInitialization(async (options) => {
        if ((await getChatRuntimeStatus()).state !== "idle") throw new Error(t("story.launch.busy"));
        return launchChat({ ...(await prepareConversation(id)), enableMobileAccess: mobileAccessEnabled }, options);
      });
      client.setQueryData(chatQueryKey, snapshot);
      await updateRuntimeStatusFromSnapshot(snapshot);
      await mobileAccess.openChat(snapshot);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };
  const [params, setParams] = useSearchParams();
  const handledWake = useRef<string | null>(null);
  const wake = params.get("pluginChat");
  useEffect(() => {
    if (!wake || !isTauriDesktop()) {
      handledWake.current = null;
      return;
    }
    if (handledWake.current === wake) return;
    handledWake.current = wake;
    void (async () => {
      try {
        const [plugin, action] = wake.split("/");
        const items = await listPluginSlotContributions();
        if (
          !items.some(
            (item) =>
              item.pluginId === plugin &&
              item.id === action &&
              item.slot === "chat-workspace-actions" &&
              item.actionType === "callback" &&
              item.externalLaunch,
          )
        ) {
          throw new Error("The requested chat plugin action is unavailable.");
        }
        const result = await runPluginSlotContribution(plugin, action);
        if (!result.conversationId) throw new Error(result.message || "The plugin did not return a conversation.");
        await launch(result.conversationId);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        setParams(
          (current) => {
            const next = new URLSearchParams(current);
            if (next.get("pluginChat") === wake) next.delete("pluginChat");
            return next;
          },
          { replace: true },
        );
      }
    })();
  }, [wake]);
  const rename = async () => {
    if (!editing || saving) return;
    setSaving(true);
    setError("");
    try {
      await renameConversation(editing.id, title);
      await client.invalidateQueries({ queryKey: conversationsQueryKey });
      setEditing(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  };
  const remove = async () => {
    if (!deleting || saving) return;
    setSaving(true);
    setError("");
    try {
      await deleteConversation(deleting.id);
      await client.invalidateQueries({ queryKey: conversationsQueryKey });
      setDeleting(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  };
  const triggerEdit = (item: ConversationSummary) => {
    if (item.behaviorId) {
      onEdit(item.id, item.kind, item.behaviorId);
    } else {
      onEdit(item.id, item.kind);
    }
  };
  return (
    <section className="conversation-library">
      <div className="conversation-library__header">
        <div className="conversation-library__title-group">
          <h1 className="conversation-library__heading">{t("conversation.workspace")}</h1>
          {headerAccessory}
        </div>
        <div className="conversation-library__toolbar">
          <div className="conversation-library__mobile-access" title={t("mobileAccess.launchHint")}>
            <Switch
              checked={mobileAccessEnabled}
              disabled={runtimeClosing || init.initializationPending}
              aria-describedby={mobileAccessHintId}
              onChange={(event) => setMobileAccessEnabled(event.target.checked)}
            >
              {t("template.field.mobileAccess")}
            </Switch>
            <span id={mobileAccessHintId} className="visually-hidden">
              {t("mobileAccess.launchHint")}
            </span>
          </div>
          <PluginSlot slot="chat-workspace-actions" onLaunchConversation={launch} />
          {!isEmpty && (
            <Button variant="primary" disabled={runtimeLaunchDisabled || init.initializationPending} onClick={onCreate}>
              {t("conversation.new")}
            </Button>
          )}
        </div>
      </div>
      <div className="conversation-library__content">
        <ActiveConversationPanel guard={guard} />
        {conversations.isPending && <p role="status">{t("common.loading")}</p>}
        {conversations.isError && <p role="alert">{conversations.error.message}</p>}
        {error && !editing && !deleting && <p role="alert">{error}</p>}
        {isEmpty && (
          <div className="conversation-library__empty">
            <img src="/chat-empty-catgirl.png" alt="" width={240} height={240} />
            <h2>{t("conversation.emptyGreeting")}</h2>
            <p>{t("conversation.empty")}</p>
            <Button variant="primary" disabled={runtimeLaunchDisabled || init.initializationPending} onClick={onCreate}>
              {t("conversation.new")}
            </Button>
          </div>
        )}
        {conversations.isError && <Button onClick={() => void conversations.refetch()}>{t("common.refresh")}</Button>}
        <div className="conversation-library__list">
          {conversations.data?.map((item) => {
            const character = characters.data?.find((entry) => item.characters.includes(entry.name));
            const sprite = character?.sprites[0]?.path;
            const name = item.title || t("conversation.untitled");
            const isStoryDirect = item.kind === "story" && !item.requiresCharacterSelection;
            const canTapCard = !isStoryDirect && !runtimeLaunchDisabled && !init.initializationPending;
            const handleMobileCardTap = (event: ReactMouseEvent<HTMLElement>) => {
              if (!canTapCard) return;
              const target = event.target instanceof Element ? event.target : null;
              if (target?.closest(".conversation-card__actions")) return;
              if (
                typeof window === "undefined" ||
                typeof window.matchMedia !== "function" ||
                !window.matchMedia("(max-width: 760px)").matches
              ) {
                return;
              }
              if (item.hasSettings) {
                void launch(item.id);
              } else {
                triggerEdit(item);
              }
            };
            return (
              <article
                className="conversation-card"
                data-mobile-clickable={canTapCard ? "true" : undefined}
                key={item.id}
                onClick={handleMobileCardTap}
              >
                <Portrait
                  active={false}
                  alt=""
                  ariaHidden
                  className="conversation-card__avatar"
                  crop={resolveSpritePortraitCrop(character, 0)}
                  loading="lazy"
                  name={character?.name || name}
                  path={sprite}
                  shape="fill"
                />
                <div className="conversation-card__content">
                  <h2>{name}</h2>
                  <div className="conversation-card__meta">
                    <ConversationTypeBadge kind={item.kind} />
                    <span>{item.characters.join(" · ")}</span>
                    <time dateTime={new Date(item.updatedAt).toISOString()}>{date.format(item.updatedAt)}</time>
                  </div>
                  <p className="conversation-card__preview">{item.preview || t("conversation.noMessages")}</p>
                </div>
                <div className="conversation-card__actions">
                  {item.kind === "story" && !item.requiresCharacterSelection ? (
                    <StoryLaunchButton
                      storyPath={item.storyPath}
                      historyPath={item.historyPath}
                      conversationId={item.hasSettings ? item.id : undefined}
                      label={t("conversation.continue")}
                      disabled={!item.storyPath || runtimeLaunchDisabled || init.initializationPending}
                    />
                  ) : (
                    <Button
                      variant="primary"
                      disabled={runtimeLaunchDisabled || init.initializationPending}
                      onClick={() => (item.hasSettings ? void launch(item.id) : triggerEdit(item))}
                    >
                      {t(item.hasSettings ? "conversation.continue" : "conversation.configureAndContinue")}
                    </Button>
                  )}
                  <IconButton
                    label={t("chat.vnExport.button")}
                    onClick={() => setExporting({ id: item.id, title: name })}
                  >
                    <BookOpen aria-hidden className="icon-button__icon" />
                  </IconButton>
                  <IconButton
                    label={t("conversation.rename")}
                    onClick={() => {
                      setEditing(item);
                      setTitle(name);
                      setError("");
                    }}
                  >
                    <Pencil aria-hidden className="icon-button__icon" />
                  </IconButton>
                  <IconButton label={t("conversation.settings")} onClick={() => triggerEdit(item)}>
                    <Settings aria-hidden className="icon-button__icon" />
                  </IconButton>
                  <IconButton
                    label={t("common.delete")}
                    onClick={() => {
                      setDeleting(item);
                      setError("");
                    }}
                  >
                    <Trash2 aria-hidden className="icon-button__icon" />
                  </IconButton>
                </div>
                {item.kind === "story" && !item.storyPath && <p role="status">{t("conversation.missingStory")}</p>}
              </article>
            );
          })}
        </div>
      </div>
      <Dialog
        open={Boolean(editing)}
        title={t("conversation.rename")}
        closeLabel={t("common.close")}
        onClose={() => {
          if (!saving) setEditing(null);
        }}
        footer={
          <Button disabled={saving || !title.trim()} onClick={() => void rename()}>
            {t("common.save")}
          </Button>
        }
      >
        <TextInput
          aria-label={t("conversation.title")}
          maxLength={120}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
        {error && <p role="alert">{error}</p>}
      </Dialog>
      <Dialog
        open={Boolean(deleting)}
        title={t("conversation.delete")}
        closeLabel={t("common.close")}
        dismissible={!saving}
        onClose={() => {
          if (!saving) setDeleting(null);
        }}
        footer={
          <>
            <Button disabled={saving} onClick={() => setDeleting(null)}>
              {t("common.cancel")}
            </Button>
            <Button variant="danger" disabled={saving} onClick={() => void remove()}>
              {t("common.delete")}
            </Button>
          </>
        }
      >
        <p>{t("conversation.deleteConfirm", { title: deleting?.title || t("conversation.untitled") })}</p>
        {error && <p role="alert">{error}</p>}
      </Dialog>
      <ChatInitializationDialog
        error={init.initializationError}
        onClose={init.closeInitialization}
        open={init.initializationOpen}
        pending={init.initializationPending}
        task={init.initializationTask}
      />
      {mobileAccess.dialog}
      <VnExportDialog
        conversationId={exporting?.id}
        defaultTitle={exporting?.title}
        onClose={() => setExporting(null)}
        open={Boolean(exporting)}
      />
    </section>
  );
}
