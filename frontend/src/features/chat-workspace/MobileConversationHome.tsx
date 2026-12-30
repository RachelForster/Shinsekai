import { useEffect, useState } from "react";
import {
  MoreHorizontal,
  Pencil,
  Play,
  QrCode,
  Search,
  Share,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
} from "lucide-react";

import { Portrait, resolveSpritePortraitCrop } from "../../shared/components/Portrait";
import { useI18n } from "../../shared/i18n";
import type { Character, ConversationSummary } from "../../shared/platform/types";
import {
  BottomSheet,
  BottomSheetAction,
  BottomSheetDivider,
  Button,
  IconButton,
  MobileTopBarSlot,
  useToast,
} from "../../shared/ui";
import { conversationTimestampMs, formatConversationTime } from "./conversationTime";
import { startsAsStory } from "./storyConversation";
import type { ActiveConversation } from "./useActiveConversation";
import "./MobileConversationHome.css";

interface MobileConversationHomeProps {
  active: ActiveConversation;
  characters: Character[] | undefined;
  conversations: ConversationSummary[];
  /** Nothing can be started now: a chat is running, closing or starting. */
  launchDisabled: boolean;
  onDelete: (item: ConversationSummary) => void;
  onExport: (item: ConversationSummary) => void;
  /** Continues the chat (a story chat with its story), or opens its settings when it was saved without any. */
  onOpen: (item: ConversationSummary) => void;
  onRename: (item: ConversationSummary) => void;
  onSettings: (item: ConversationSummary) => void;
}

/** A story chat that lost its story cannot be continued from here. */
function missesStory(item: ConversationSummary): boolean {
  return startsAsStory(item) && !item.storyPath;
}

function ConversationAvatar({
  characters,
  className,
  item,
  title,
}: {
  characters: Character[] | undefined;
  className: string;
  item: ConversationSummary;
  title: string;
}) {
  const character = characters?.find((entry) => item.characters.includes(entry.name));
  return (
    <Portrait
      active={false}
      alt=""
      ariaHidden
      className={className}
      crop={resolveSpritePortraitCrop(character, 0)}
      loading="lazy"
      name={character?.name || title}
      path={character?.sprites[0]?.path}
      shape="fill"
    />
  );
}

/** The phone's Chats tab: the chat to pick up again, then every chat as a row with its own menu. */
export function MobileConversationHome({
  active,
  characters,
  conversations,
  launchDisabled,
  onDelete,
  onExport,
  onOpen,
  onRename,
  onSettings,
}: MobileConversationHomeProps) {
  const { t, language } = useI18n();
  const { showToast } = useToast();
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [menuFor, setMenuFor] = useState<ConversationSummary | null>(null);
  const [activeMenuOpen, setActiveMenuOpen] = useState(false);

  const titleOf = (item: ConversationSummary) => item.title || t("conversation.untitled");
  const isEmpty = conversations.length === 0;
  const searchOpen = searching && !isEmpty;
  const needle = searchOpen ? query.trim().toLowerCase() : "";
  const visible = needle
    ? conversations.filter(
        (item) =>
          titleOf(item).toLowerCase().includes(needle) ||
          item.characters.some((name) => name.toLowerCase().includes(needle)),
      )
    : conversations;
  const running = active.active
    ? (conversations.find((item) => item.id === active.conversation?.id) ?? active.conversation)
    : null;
  const runningTitle = running ? titleOf(running) : t("conversation.untitled");
  const recent = active.active ? null : (conversations[0] ?? null);

  const open = (item: ConversationSummary) => {
    if (active.active) {
      if (item.id === active.conversation?.id) {
        void active.openChat();
      } else {
        showToast({ kind: "info", title: t("conversation.activeHint") });
      }
      return;
    }
    if (missesStory(item)) {
      showToast({ kind: "info", title: t("conversation.missingStory") });
      return;
    }
    if (!launchDisabled) {
      onOpen(item);
    }
  };

  const closeSearch = () => {
    setSearching(false);
    setQuery("");
  };
  useEffect(() => {
    // The last chat was deleted while searching: there is nothing left to search, now or when a chat is added.
    if (isEmpty) closeSearch();
  }, [isEmpty]);

  const pickFromMenu = (action: (item: ConversationSummary) => void) => {
    const item = menuFor;
    setMenuFor(null);
    if (item) {
      action(item);
    }
  };

  return (
    <div className="conversation-home">
      {searchOpen ? (
        <MobileTopBarSlot slot="title">
          <input
            aria-label={t("conversation.mobile.search")}
            autoFocus
            className="conversation-home__search-input"
            enterKeyHint="search"
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("conversation.mobile.searchPlaceholder")}
            type="search"
            value={query}
          />
        </MobileTopBarSlot>
      ) : null}
      {!isEmpty ? (
        <MobileTopBarSlot slot="end">
          {searchOpen ? (
            <IconButton
              className="conversation-home__bar-button"
              label={t("conversation.mobile.searchClose")}
              onClick={closeSearch}
            >
              <X aria-hidden className="icon-button__icon" />
            </IconButton>
          ) : (
            <IconButton
              className="conversation-home__bar-button"
              label={t("conversation.mobile.search")}
              onClick={() => setSearching(true)}
            >
              <Search aria-hidden className="icon-button__icon" />
            </IconButton>
          )}
        </MobileTopBarSlot>
      ) : null}

      {!needle && active.active ? (
        <section aria-label={t("conversation.activeTitle")} className="conversation-home__section">
          <h2 className="conversation-home__heading">{t("conversation.activeTitle")}</h2>
          <div className="conversation-continue">
            <div className="conversation-continue__head">
              {running ? (
                <ConversationAvatar
                  characters={characters}
                  className="conversation-continue__avatar"
                  item={running}
                  title={runningTitle}
                />
              ) : null}
              <div className="conversation-continue__text">
                <div className="conversation-continue__title-line">
                  <strong className="conversation-continue__title">{runningTitle}</strong>
                  <span className="conversation-continue__pill">{t("conversation.mobile.running")}</span>
                </div>
                <p className="conversation-continue__preview" role="status">
                  {active.busy ? t("conversation.ending") : running?.preview || t("conversation.activeHint")}
                </p>
              </div>
              <button
                aria-label={t("conversation.mobile.moreFor", { title: runningTitle })}
                className="conversation-row__more"
                disabled={active.busy || !active.ready}
                onClick={() => setActiveMenuOpen(true)}
                type="button"
              >
                <MoreHorizontal aria-hidden />
              </button>
            </div>
            <Button
              className="conversation-continue__action"
              disabled={active.busy || !active.ready}
              icon={<Play aria-hidden className="button__icon" />}
              onClick={() => void active.openChat()}
              variant="primary"
            >
              {t("conversation.continue")}
            </Button>
            {active.errorMessage ? (
              <p className="conversation-home__error" role="alert">
                {active.errorMessage}
              </p>
            ) : null}
            {active.refresh ? (
              <Button className="conversation-home__retry" onClick={active.refresh}>
                {t("common.refresh")}
              </Button>
            ) : null}
          </div>
        </section>
      ) : null}

      {!needle && recent ? (
        <section aria-label={t("conversation.mobile.continueLast")} className="conversation-home__section">
          <h2 className="conversation-home__heading">{t("conversation.mobile.continueLast")}</h2>
          <div className="conversation-continue">
            <div className="conversation-continue__head">
              <ConversationAvatar
                characters={characters}
                className="conversation-continue__avatar"
                item={recent}
                title={titleOf(recent)}
              />
              <div className="conversation-continue__text">
                <div className="conversation-continue__title-line">
                  <strong className="conversation-continue__title">{titleOf(recent)}</strong>
                </div>
                <p className="conversation-continue__preview">{recent.preview || t("conversation.noMessages")}</p>
              </div>
            </div>
            <Button
              className="conversation-continue__action"
              disabled={launchDisabled || missesStory(recent)}
              icon={<Play aria-hidden className="button__icon" />}
              onClick={() => open(recent)}
              variant="primary"
            >
              {t(
                recent.hasSettings || startsAsStory(recent)
                  ? "conversation.continue"
                  : "conversation.configureAndContinue",
              )}
            </Button>
          </div>
        </section>
      ) : null}

      {!isEmpty ? (
        <section aria-label={t("conversation.mobile.all")} className="conversation-home__section">
          <h2 className="conversation-home__heading">{t("conversation.mobile.all")}</h2>
          {visible.length === 0 ? (
            <p className="conversation-home__no-match" role="status">
              {t("conversation.mobile.searchEmpty", { query: query.trim() })}
            </p>
          ) : (
            <ul className="conversation-rows">
              {visible.map((item) => {
                const title = titleOf(item);
                return (
                  <li className="conversation-row" key={item.id}>
                    <button className="conversation-row__main" onClick={() => open(item)} type="button">
                      <ConversationAvatar
                        characters={characters}
                        className="conversation-row__avatar"
                        item={item}
                        title={title}
                      />
                      <span className="conversation-row__text">
                        <span className="conversation-row__title-line">
                          <strong className="conversation-row__title">{title}</strong>
                          <time
                            className="conversation-row__time"
                            dateTime={new Date(conversationTimestampMs(item.updatedAt)).toISOString()}
                          >
                            {formatConversationTime(item.updatedAt, language)}
                          </time>
                        </span>
                        <span className="conversation-row__meta">
                          {[t(`conversation.${item.kind}`), ...item.characters].join(" · ")}
                        </span>
                        <span className="conversation-row__preview">
                          {item.kind === "story" && !item.storyPath
                            ? t("conversation.missingStory")
                            : item.preview || t("conversation.noMessages")}
                        </span>
                      </span>
                    </button>
                    <button
                      aria-label={t("conversation.mobile.moreFor", { title })}
                      className="conversation-row__more"
                      onClick={() => setMenuFor(item)}
                      type="button"
                    >
                      <MoreHorizontal aria-hidden />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : null}

      <BottomSheet
        closeLabel={t("common.close")}
        onClose={() => setMenuFor(null)}
        open={Boolean(menuFor)}
        title={menuFor ? titleOf(menuFor) : undefined}
      >
        <BottomSheetAction icon={<Pencil />} label={t("conversation.rename")} onClick={() => pickFromMenu(onRename)} />
        <BottomSheetAction
          icon={<SlidersHorizontal />}
          label={t("conversation.settings")}
          onClick={() => pickFromMenu(onSettings)}
        />
        <BottomSheetAction icon={<Share />} label={t("chat.vnExport.button")} onClick={() => pickFromMenu(onExport)} />
        <BottomSheetDivider />
        <BottomSheetAction
          danger
          icon={<Trash2 />}
          label={t("conversation.delete")}
          onClick={() => pickFromMenu(onDelete)}
        />
      </BottomSheet>

      <BottomSheet
        closeLabel={t("common.close")}
        onClose={() => setActiveMenuOpen(false)}
        open={activeMenuOpen && active.active}
        title={runningTitle}
      >
        {active.mobileAccessEnabled ? (
          <>
            <BottomSheetAction
              icon={<QrCode />}
              label={t("conversation.showQr")}
              onClick={() => {
                setActiveMenuOpen(false);
                active.showQr();
              }}
            />
            <BottomSheetDivider />
          </>
        ) : null}
        <BottomSheetAction
          danger
          icon={<Square />}
          label={t("conversation.endChat")}
          onClick={() => {
            setActiveMenuOpen(false);
            active.requestEnd();
          }}
        />
      </BottomSheet>
    </div>
  );
}
