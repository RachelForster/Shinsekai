import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, Check, Copy, FileText, Image as ImageIcon, Phone, Square, Video, Volume2 } from "lucide-react";

import { Portrait, resolveSpritePortraitCrop } from "../../../shared/components/Portrait";
import { useI18n } from "../../../shared/i18n";
import type { Character, ImThreadContext, ImThreadSummary } from "../../../shared/platform/types";
import { formatCallRecordLabel } from "../callRecord";
import type { ImTimelineItem } from "../types";
import { ImVoiceBubble } from "./ImVoiceBubble";
import "./ImMessageList.css";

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
  context: ImThreadContext | null;
  onCopyMessage: (text: string) => void;
  onToggleVoice: (voiceId: string) => void;
  playingVoiceId: string | null;
  sending: boolean;
  timelineItems: readonly ImTimelineItem[];
}

export function ImMessageList({
  activeThread,
  characters,
  context,
  onCopyMessage,
  onToggleVoice,
  playingVoiceId,
  sending,
  timelineItems,
}: ImMessageListProps) {
  const { t } = useI18n();
  const scrollRef = useRef<HTMLDivElement | null>(null);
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

  useLayoutEffect(() => {
    if (stickToBottomRef.current) {
      scrollToBottom("auto");
    }
  }, [activeThread?.id, scrollToBottom, sending, timelineItems.length]);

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
  const multiCharacter = (activeThread?.characters.length ?? 0) > 1 || activeThread?.chatType === "group";
  const memoryStatusText = t(
    context?.sharedMemoryAvailable === false ? "im.header.sharedMemoryOff" : "im.header.sharedMemoryOn",
  );

  return (
    <div className="im-thread">
      <div aria-label={t("im.thread.ariaLabel")} className="im-thread__scroll" onScroll={handleScroll} ref={scrollRef}>
        {!activeThread ? (
          <div className="im-thread__empty-card">
            <h3>{t("im.header.selectConversation")}</h3>
            <p>{t("im.thread.emptyHintNew")}</p>
          </div>
        ) : timelineItems.length === 0 && !sending ? (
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
            <p>{context?.templateScenario || t("im.thread.noHistoryReady", { memory: memoryStatusText })}</p>
          </div>
        ) : (
          <div className="im-thread__list">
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
              const showSenderName = !isUser && (multiCharacter || !item.isGroupedWithPrev);
              const voiceUnread = Boolean(item.voiceId && !item.voiceRead && !playedVoiceIds.has(item.voiceId));

              return (
                <div
                  className={`im-msg-row ${isUser ? "im-msg-row--user" : "im-msg-row--assistant"}`}
                  data-grouped={item.isGroupedWithPrev ? "true" : "false"}
                  key={item.id}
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
                      {isUser ? (
                        <div className="im-msg-row__hover-tools">
                          {item.body ? (
                            <button
                              aria-label={t("im.thread.copyMessage")}
                              className="im-msg-row__mini-btn"
                              onClick={() => handleCopy(item.id, item.body)}
                              title={t("im.thread.copyMessage")}
                              type="button"
                            >
                              {copiedId === item.id ? <Check aria-hidden size={13} /> : <Copy aria-hidden size={13} />}
                            </button>
                          ) : null}
                        </div>
                      ) : null}

                      {isVoiceBubble && item.voiceId ? (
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
                          {item.body ? <div className="im-bubble__text">{item.body}</div> : null}
                        </div>
                      )}

                      {!isUser ? (
                        <div className="im-msg-row__hover-tools">
                          {item.voiceId && !isVoiceBubble ? (
                            <button
                              aria-label={t(isVoicePlaying ? "im.thread.stopVoice" : "im.thread.playVoice")}
                              className="im-msg-row__mini-btn im-msg-row__mini-btn--visible"
                              data-playing={isVoicePlaying ? "true" : "false"}
                              onClick={() => onToggleVoice(item.voiceId!)}
                              title={t(isVoicePlaying ? "im.thread.stopVoice" : "im.thread.playVoice")}
                              type="button"
                            >
                              {isVoicePlaying ? <Square aria-hidden size={12} /> : <Volume2 aria-hidden size={13} />}
                            </button>
                          ) : null}
                          {item.body ? (
                            <button
                              aria-label={t("im.thread.copyMessage")}
                              className="im-msg-row__mini-btn"
                              onClick={() => handleCopy(item.id, item.body)}
                              title={t("im.thread.copyMessage")}
                              type="button"
                            >
                              {copiedId === item.id ? <Check aria-hidden size={13} /> : <Copy aria-hidden size={13} />}
                            </button>
                          ) : null}
                        </div>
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
            })}

            {sending ? (
              <div className="im-msg-row im-msg-row--assistant" aria-live="polite">
                <Portrait
                  active={false}
                  alt={primaryCharacter?.name || ""}
                  className="im-msg-row__avatar"
                  crop={resolveSpritePortraitCrop(primaryCharacter, 0)}
                  name={primaryCharacter?.name || activeThread.title || "?"}
                  path={primaryCharacter?.sprites[0]?.path}
                  shape="circle"
                  size={36}
                />
                <div className="im-bubble im-bubble--assistant im-bubble--typing" aria-label={t("im.header.typing")}>
                  <span className="im-typing-dots" aria-hidden>
                    <i />
                    <i />
                    <i />
                  </span>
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
