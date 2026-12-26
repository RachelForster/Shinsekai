import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { ArrowDown, Check, FileText, Image as ImageIcon, Phone, Video } from "lucide-react";

import { Portrait, resolveSpritePortraitCrop } from "../../../shared/components/Portrait";
import { useI18n } from "../../../shared/i18n";
import type {
  Character,
  ImForwardSegmentData,
  ImMentionAllSegment,
  ImMentionSegment,
  ImTextSegment,
  ImThreadSummary,
} from "../../../shared/platform/types";
import type { MarqueeRect } from "../hooks/useImMessageSelection";
import { formatCallRecordLabel } from "../model/callRecord";
import type { ImTimelineItem } from "../types";
import { ImForwardCard } from "./ImForwardCard";
import { ImMessageHoverTools } from "./ImMessageHoverTools";
import { ImVoiceBubble } from "./ImVoiceBubble";
import "./ImMessageList.css";

function renderBubbleBody(item: Extract<ImTimelineItem, { type: "message" }>) {
  const inlineSegments = (item.segments ?? []).filter(
    (seg): seg is ImTextSegment | ImMentionSegment | ImMentionAllSegment =>
      seg.type === "text" || seg.type === "mention" || seg.type === "mention_all",
  );
  const hasMention = inlineSegments.some((seg) => seg.type === "mention" || seg.type === "mention_all");
  if (!hasMention) {
    return item.body ? <div className="im-bubble__text">{item.body}</div> : null;
  }
  return (
    <div className="im-bubble__text">
      {inlineSegments.map((seg, idx) => {
        if (seg.type === "text") {
          return <Fragment key={idx}>{seg.data.text}</Fragment>;
        }
        if (seg.type === "mention_all") {
          return (
            <span className="im-bubble__mention" key={idx}>
              @all
            </span>
          );
        }
        const label = (seg.data.name || seg.data.user_id || "").trim();
        return label ? (
          <span className="im-bubble__mention" key={idx}>
            @{label}
          </span>
        ) : null;
      })}
    </div>
  );
}

const PLAYED_VOICES_STORAGE_KEY = "shinsekai:im-played-voices";

function loadPlayedVoiceIds(): ReadonlySet<string> {
  try {
    const raw = window.sessionStorage.getItem(PLAYED_VOICES_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? new Set(parsed.filter((id): id is string => typeof id === "string")) : new Set();
  } catch {
    return new Set();
  }
}

export interface ImMessageListProps {
  activeThread: ImThreadSummary | null;
  characters: readonly Character[];
  listRef?: MutableRefObject<HTMLDivElement | null>;
  marqueeRect?: MarqueeRect | null;
  onCopyMessage: (text: string) => void;
  onEnterSelectionMode?: (messageId: string) => void;
  onForwardSingle?: (messageId: string) => void;
  onOpenForwardPreview?: (data: ImForwardSegmentData) => void;
  onPointerDown?: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onToggleSelectMessage?: (messageId: string) => void;
  onToggleVoice: (voiceId: string) => void;
  playingVoiceId: string | null;
  scrollRefExternal?: MutableRefObject<HTMLDivElement | null>;
  selectedIds?: ReadonlySet<string>;
  selectionMode?: boolean;
  sending: boolean;
  timelineItems: readonly ImTimelineItem[];
  typingSpeaker?: string | null;
}

export function ImMessageList({
  activeThread,
  characters,
  listRef,
  marqueeRect = null,
  onCopyMessage,
  onEnterSelectionMode,
  onForwardSingle,
  onOpenForwardPreview,
  onPointerDown,
  onToggleSelectMessage,
  onToggleVoice,
  playingVoiceId,
  scrollRefExternal,
  selectedIds,
  selectionMode = false,
  sending,
  timelineItems,
  typingSpeaker = null,
}: ImMessageListProps) {
  const { t } = useI18n();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const assignScrollRef = useCallback(
    (node: HTMLDivElement | null) => {
      scrollRef.current = node;
      if (scrollRefExternal) {
        scrollRefExternal.current = node;
      }
    },
    [scrollRefExternal],
  );
  const stickToBottomRef = useRef(true);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [playedVoiceIds, setPlayedVoiceIds] = useState<ReadonlySet<string>>(() => loadPlayedVoiceIds());

  const markVoiceRead = useCallback((voiceId: string) => {
    setPlayedVoiceIds((current) => {
      if (current.has(voiceId)) return current;
      const next = new Set(current);
      next.add(voiceId);
      try {
        window.sessionStorage.setItem(PLAYED_VOICES_STORAGE_KEY, JSON.stringify([...next].slice(-200)));
      } catch {
        // Ignore storage errors in restricted environments.
      }
      return next;
    });
  }, []);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "auto") => {
    const element = scrollRef.current;
    if (!element) return;
    element.scrollTo({ behavior, top: element.scrollHeight });
    stickToBottomRef.current = true;
    setShowJumpToLatest(false);
  }, []);

  useEffect(() => {
    stickToBottomRef.current = true;
    setShowJumpToLatest(false);
  }, [activeThread?.id]);

  const isTyping = sending || Boolean(typingSpeaker);

  useLayoutEffect(() => {
    if (stickToBottomRef.current) {
      scrollToBottom("auto");
    }
  }, [activeThread?.id, isTyping, scrollToBottom, timelineItems.length, typingSpeaker]);

  const handleScroll = () => {
    const element = scrollRef.current;
    if (!element) return;
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    const nearBottom = distance < 72;
    stickToBottomRef.current = nearBottom;
    setShowJumpToLatest(!nearBottom);
  };

  const handleCopy = (id: string, body: string) => {
    onCopyMessage(body);
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((current) => (current === id ? null : current));
    }, 1500);
  };

  const primaryCharacter = activeThread
    ? characters.find((item) => activeThread.characters.includes(item.name))
    : undefined;
  const typingCharacter = typingSpeaker
    ? characters.find((item) => item.name === typingSpeaker) || primaryCharacter
    : primaryCharacter;
  const multiCharacter = (activeThread?.characters.length ?? 0) > 1 || activeThread?.chatType === "group";

  return (
    <div className="im-thread">
      <div
        aria-label={t("im.thread.ariaLabel")}
        className="im-thread__scroll"
        onPointerDown={onPointerDown}
        onScroll={handleScroll}
        ref={assignScrollRef}
      >
        {!activeThread ? (
          <div className="im-thread__empty-card">
            <h3>{t("im.header.selectConversation")}</h3>
            <p>{t("im.thread.emptyHintNew")}</p>
          </div>
        ) : timelineItems.length === 0 && !isTyping ? (
          <div className="im-thread__empty-card">
            <Portrait
              active={false}
              alt=""
              ariaHidden
              className="im-thread__empty-avatar"
              crop={resolveSpritePortraitCrop(primaryCharacter, 0)}
              name={primaryCharacter?.name || activeThread.title || t("conversation.untitled")}
              path={primaryCharacter?.sprites[0]?.path}
              shape="circle"
              size={64}
            />
            <h3>{activeThread.title || activeThread.characters.join(" · ") || t("conversation.untitled")}</h3>
            <p>{t("im.thread.noHistoryYet")}</p>
          </div>
        ) : (
          <div className={`im-thread__list${selectionMode ? " im-thread__list--selecting" : ""}`} ref={listRef}>
            {marqueeRect && (marqueeRect.width > 2 || marqueeRect.height > 2) ? (
              <div
                aria-hidden
                className="im-thread__marquee"
                style={{
                  height: marqueeRect.height,
                  left: marqueeRect.left,
                  top: marqueeRect.top,
                  width: marqueeRect.width,
                }}
              />
            ) : null}
            {timelineItems.map((item) => {
              if (item.type === "timestamp") {
                return (
                  <div className="im-timestamp" key={item.id}>
                    <span>{item.label}</span>
                  </div>
                );
              }
              if (item.type === "call_record") {
                const isVideoRecord = item.record.mode === "video";
                return (
                  <div className="im-call-record" key={item.id}>
                    <span className="im-call-record__pill" data-outcome={item.record.outcome}>
                      {isVideoRecord ? <Video aria-hidden size={13} /> : <Phone aria-hidden size={13} />}
                      <span>{formatCallRecordLabel(item.record, t)}</span>
                    </span>
                  </div>
                );
              }
              if (item.role === "system") {
                return (
                  <div className="im-system-msg" key={item.id}>
                    <span>{item.body}</span>
                  </div>
                );
              }
              const isUser = item.role === "user";
              const isVoicePlaying = Boolean(item.voiceId && playingVoiceId === item.voiceId);
              const isVoiceBubble = !isUser && item.messageType === "voice" && Boolean(item.voiceId);
              const forwardSeg = (item.segments ?? []).find((seg) => seg.type === "shinsekai.forward");
              const showSenderName = !isUser && (multiCharacter || !item.isGroupedWithPrev);
              const voiceUnread = Boolean(item.voiceId && !item.voiceRead && !playedVoiceIds.has(item.voiceId));
              const selectable = !item.isOptimistic;
              const isSelected = Boolean(selectedIds?.has(item.id));

              const rowBody = (
                <div
                  className={`im-msg-row ${isUser ? "im-msg-row--user" : "im-msg-row--assistant"}`}
                  data-grouped={item.isGroupedWithPrev ? "true" : "false"}
                >
                  {!isUser ? (
                    <Portrait
                      active={false}
                      alt={item.senderName}
                      className="im-msg-row__avatar"
                      crop={item.avatar.crop}
                      loading="lazy"
                      name={item.avatar.name}
                      path={item.avatar.path}
                      shape="circle"
                      size={36}
                    />
                  ) : null}

                  <div className="im-msg-row__stack">
                    {showSenderName ? <span className="im-msg-row__sender">{item.senderName}</span> : null}
                    <div className="im-msg-row__bubble-wrap">
                      {isUser && !selectionMode && selectable ? (
                        <ImMessageHoverTools
                          body={item.body}
                          copied={copiedId === item.id}
                          isUser
                          isVoiceBubble={isVoiceBubble}
                          isVoicePlaying={isVoicePlaying}
                          onCopy={() => handleCopy(item.id, item.body)}
                          onEnterSelectionMode={onEnterSelectionMode ? () => onEnterSelectionMode(item.id) : undefined}
                          onForwardSingle={onForwardSingle ? () => onForwardSingle(item.id) : undefined}
                        />
                      ) : null}

                      {forwardSeg && forwardSeg.type === "shinsekai.forward" ? (
                        <ImForwardCard data={forwardSeg.data} onOpen={(data) => onOpenForwardPreview?.(data)} />
                      ) : isVoiceBubble && item.voiceId ? (
                        <ImVoiceBubble
                          body={item.body}
                          durationMs={item.voiceDurationMs}
                          isUser={isUser}
                          onMarkRead={markVoiceRead}
                          onToggleVoice={onToggleVoice}
                          playing={isVoicePlaying}
                          unread={voiceUnread}
                          voiceId={item.voiceId}
                        />
                      ) : (
                        <div
                          className={`im-bubble ${isUser ? "im-bubble--user" : "im-bubble--assistant"}`}
                          data-optimistic={item.isOptimistic ? "true" : "false"}
                        >
                          {item.attachments.length > 0 ? (
                            <div className="im-bubble__attachments">
                              {item.attachments.map((att, index) => (
                                <span className="im-bubble__attachment" key={`${att.kind}:${att.name}:${index}`}>
                                  {att.kind === "image" ? (
                                    <ImageIcon aria-hidden size={13} />
                                  ) : (
                                    <FileText aria-hidden size={13} />
                                  )}
                                  <span>{att.name}</span>
                                </span>
                              ))}
                            </div>
                          ) : null}
                          {renderBubbleBody(item)}
                        </div>
                      )}

                      {!isUser && !selectionMode && selectable ? (
                        <ImMessageHoverTools
                          body={item.body}
                          copied={copiedId === item.id}
                          isUser={false}
                          isVoiceBubble={isVoiceBubble}
                          isVoicePlaying={isVoicePlaying}
                          onCopy={() => handleCopy(item.id, item.body)}
                          onEnterSelectionMode={onEnterSelectionMode ? () => onEnterSelectionMode(item.id) : undefined}
                          onForwardSingle={onForwardSingle ? () => onForwardSingle(item.id) : undefined}
                          onToggleVoice={item.voiceId ? () => onToggleVoice(item.voiceId!) : undefined}
                          voiceId={item.voiceId}
                        />
                      ) : null}
                    </div>
                  </div>

                  {isUser ? (
                    <Portrait
                      active={false}
                      alt={item.senderName}
                      className="im-msg-row__avatar"
                      crop={item.avatar.crop}
                      loading="lazy"
                      name={item.avatar.name}
                      path={item.avatar.path}
                      shape="circle"
                      size={36}
                    />
                  ) : null}
                </div>
              );

              return (
                <div
                  aria-selected={selectionMode && selectable ? isSelected : undefined}
                  className="im-select-row"
                  data-selectable-msg-id={selectable ? item.id : undefined}
                  data-selected={isSelected ? "true" : "false"}
                  data-selection-mode={selectionMode ? "true" : "false"}
                  key={item.id}
                  onClick={(event) => {
                    if (!selectionMode || !selectable) return;
                    if ((event.target as HTMLElement | null)?.closest("button, a")) return;
                    onToggleSelectMessage?.(item.id);
                  }}
                >
                  {selectionMode && selectable ? (
                    <span aria-hidden className="im-select-row__check" data-selected={isSelected ? "true" : "false"}>
                      {isSelected ? <Check size={12} /> : null}
                    </span>
                  ) : null}
                  <div className="im-select-row__content">{rowBody}</div>
                </div>
              );
            })}

            {isTyping ? (
              <div className="im-msg-row im-msg-row--assistant" aria-live="polite">
                <Portrait
                  active={false}
                  alt={typingCharacter?.name || typingSpeaker || ""}
                  className="im-msg-row__avatar"
                  crop={resolveSpritePortraitCrop(typingCharacter, 0)}
                  name={typingCharacter?.name || typingSpeaker || activeThread.title || "?"}
                  path={typingCharacter?.sprites[0]?.path}
                  shape="circle"
                  size={36}
                />
                <div className="im-msg-row__stack">
                  {multiCharacter && typingSpeaker ? <span className="im-msg-row__sender">{typingSpeaker}</span> : null}
                  <div className="im-bubble im-bubble--assistant im-bubble--typing" aria-label={t("im.header.typing")}>
                    <span className="im-typing-dots" aria-hidden>
                      <i />
                      <i />
                      <i />
                    </span>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>

      {showJumpToLatest ? (
        <button className="im-thread__jump-btn" onClick={() => scrollToBottom("smooth")} type="button">
          <ArrowDown aria-hidden size={14} />
          <span>{t("im.thread.jumpToLatest")}</span>
        </button>
      ) : null}
    </div>
  );
}
