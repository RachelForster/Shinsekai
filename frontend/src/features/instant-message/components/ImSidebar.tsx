import type { ReactNode } from "react";
import { Plus, Search, Users, X } from "lucide-react";

import { Portrait, resolveSpritePortraitCrop } from "../../../shared/components/Portrait";
import { useI18n } from "../../../shared/i18n";
import type { Character, ImThreadSummary } from "../../../shared/platform/types";
import { formatImPreviewText, formatTimelineDividerLabel } from "../model/messageModel";
import "./ImSidebar.css";

export interface ImSidebarProps {
  activeThreadId: string | null;
  characters: readonly Character[];
  headerSwitcher?: ReactNode;
  loading?: boolean;
  onOpenQuickCreate: (prefill?: string) => void;
  onSearchChange: (value: string) => void;
  onSelectThread: (threadId: string) => void;
  search: string;
  threads: readonly ImThreadSummary[];
}

export function ImSidebar({
  activeThreadId,
  characters,
  headerSwitcher,
  loading = false,
  onOpenQuickCreate,
  onSearchChange,
  onSelectThread,
  search,
  threads,
}: ImSidebarProps) {
  const { t } = useI18n();

  return (
    <aside aria-label={t("im.sidebar.ariaLabel")} className="im-sidebar">
      {headerSwitcher ? <div className="im-sidebar__switcher-bar">{headerSwitcher}</div> : null}
      <div className="im-sidebar__top">
        <label className="im-sidebar__search">
          <Search aria-hidden className="im-sidebar__search-icon" size={14} />
          <input
            aria-label={t("im.sidebar.searchPlaceholder")}
            className="im-sidebar__search-input"
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder={t("im.sidebar.searchPlaceholder")}
            type="search"
            value={search}
          />
          {search ? (
            <button
              aria-label={t("im.sidebar.clearSearch")}
              className="im-sidebar__search-clear"
              onClick={() => onSearchChange("")}
              type="button"
            >
              <X aria-hidden size={12} />
            </button>
          ) : null}
        </label>

        <button
          aria-label={t("im.sidebar.newChat")}
          className="im-sidebar__add-btn"
          data-im-mobile-primary=""
          onClick={() => onOpenQuickCreate(search.trim())}
          title={t("im.sidebar.newChat")}
          type="button"
        >
          <Plus aria-hidden size={16} />
        </button>
      </div>

      <div className="im-sidebar__list" role="listbox" aria-label={t("im.sidebar.ariaLabel")}>
        {loading && threads.length === 0 ? (
          <p className="im-sidebar__empty" role="status">
            {t("common.loading")}
          </p>
        ) : threads.length === 0 ? (
          <p className="im-sidebar__empty">{t(search.trim() ? "im.sidebar.noMatch" : "im.sidebar.empty")}</p>
        ) : (
          threads.map((thread) => {
            const active = thread.id === activeThreadId;
            const participantChars = thread.characters.map(
              (name) =>
                characters.find((entry) => entry.name === name) ?? { name, sprites: [] as Character["sprites"] },
            );
            const primaryChar = participantChars[0];
            const isGroup = thread.chatType === "group" || thread.characters.length > 1;
            const displayTitle = thread.title || thread.characters.join(" · ") || t("conversation.untitled");
            const timeStamp = thread.lastMessageAt || thread.updatedAt;
            const timeLabel = formatTimelineDividerLabel(timeStamp);
            const rawPreview = thread.lastPreview || thread.topic || thread.templateName || "";
            const previewText = formatImPreviewText(rawPreview, t) || t("im.thread.noHistoryYet");

            return (
              <button
                aria-selected={active}
                className="im-sidebar__item"
                data-selected={active ? "true" : "false"}
                key={thread.id}
                onClick={() => onSelectThread(thread.id)}
                role="option"
                type="button"
              >
                <div className="im-sidebar__avatar-wrap">
                  {isGroup ? (
                    <div aria-hidden className="im-sidebar__group-avatar">
                      {participantChars.slice(0, 4).map((member) => {
                        const charObj = "avatars" in member ? (member as Character) : undefined;
                        return (
                          <Portrait
                            active={false}
                            alt=""
                            ariaHidden
                            className="im-sidebar__group-tile"
                            crop={resolveSpritePortraitCrop(charObj, 0)}
                            key={member.name}
                            name={member.name}
                            path={charObj?.sprites?.[0]?.path}
                            shape="square"
                            size={17}
                          />
                        );
                      })}
                    </div>
                  ) : (
                    <Portrait
                      active={false}
                      alt=""
                      ariaHidden
                      className="im-sidebar__avatar"
                      crop={resolveSpritePortraitCrop(
                        "avatars" in (primaryChar ?? {}) ? (primaryChar as Character) : undefined,
                        0,
                      )}
                      loading="lazy"
                      name={primaryChar?.name || displayTitle}
                      path={primaryChar?.sprites[0]?.path}
                      shape="circle"
                      size={40}
                    />
                  )}
                  {thread.unreadCount > 0 ? (
                    <span aria-hidden className="im-sidebar__unread-dot" title={String(thread.unreadCount)} />
                  ) : null}
                </div>

                <div className="im-sidebar__meta">
                  <div className="im-sidebar__row-top">
                    <div className="im-sidebar__name-group">
                      <span className="im-sidebar__name">{displayTitle}</span>
                      {isGroup ? (
                        <span className="im-sidebar__tag" title={thread.characters.join(", ")}>
                          <Users aria-hidden size={10} />
                          <span>{t("im.sidebar.groupTag", { count: thread.characters.length })}</span>
                        </span>
                      ) : null}
                      {thread.templateName ? (
                        <span className="im-sidebar__tag im-sidebar__tag--template" title={thread.templateName}>
                          {thread.templateName}
                        </span>
                      ) : null}
                    </div>
                    {timeLabel ? <span className="im-sidebar__time">{timeLabel}</span> : null}
                  </div>
                  <span className="im-sidebar__preview">{previewText}</span>
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
