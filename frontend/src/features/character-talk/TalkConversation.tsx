import { useEffect, useRef } from "react";

import { AgentPreparation, isAgentUnready } from "../../entities/agent/ui/AgentPreparation";
import { MessageText } from "../../entities/agent/ui/MessageText";
import { useAgentRuntime } from "../../entities/agent/useAgentRuntime";
import { useI18n, type MessageKey } from "../../shared/i18n";
import { formatPlatformError, platformErrorCode } from "../../shared/platform/errors";
import { Button } from "../../shared/ui";
import { PictureError } from "../agent/pictureMessage";
import { AgentRuntimeNotices, needsUser } from "../chat-stage/components/AgentRuntimeNotices";
import { TaskCard } from "../chat-stage/task-cards/TaskCard";
import { TalkComposer } from "./TalkComposer";
import { useCharacterTalk } from "./useCharacterTalk";

const IDEA_KEYS = [
  "quickTalk.idea.errors",
  "quickTalk.idea.sound",
  "quickTalk.idea.silent",
  "quickTalk.idea.setup",
] as const;

/** How often the window looks whether the assistant waits for the user before it takes jobs. */
const RUNTIME_POLL_MS = 5000;

interface TalkConversationProps {
  /** Out of sight while another character is picked. */
  hidden: boolean;
  name: string;
  onConnectAi: () => void;
  onNews: () => void;
  open: boolean;
  /** The character's name as it is shown. */
  title: string;
}

/** The lines, the jobs handed over between them, and the box to write in. */
export function TalkConversation({ hidden, name, onConnectAi, onNews, open, title }: TalkConversationProps) {
  const { t } = useI18n();
  const { dismiss, failed, items, pending, refresh, retry, send } = useCharacterTalk({ name, onNews, open });
  const runtime = useAgentRuntime({ enabled: open, interval: RUNTIME_POLL_MS });
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const visible = open && !hidden;

  useEffect(() => {
    if (visible) input.current?.focus();
  }, [visible]);
  /** For what goes away when it is clicked: the user writes on, and Escape still closes the window. */
  const thenWrite =
    <Args extends unknown[]>(act: (...args: Args) => void) =>
    (...args: Args) => {
      act(...args);
      input.current?.focus();
    };

  /** Changes when there is something new to see, a job's question included. */
  const latest = items
    .map((item) => (item.kind === "task" ? `${item.card.head.status}${!!item.card.transcript?.input}` : item.id))
    .join();
  useEffect(() => {
    if (visible && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [failed, latest, pending, visible]);

  return (
    <div className="talk" hidden={hidden}>
      <div aria-label={t("quickTalk.messages")} className="talk__list" ref={list} role="log" tabIndex={0}>
        {items.length ? null : (
          <div className="talk__empty">
            <p>{t("quickTalk.empty")}</p>
            {IDEA_KEYS.map((key) => (
              <button className="talk__idea" key={key} onClick={thenWrite(() => send({ text: t(key) }))} type="button">
                {t(key)}
              </button>
            ))}
          </div>
        )}
        {items.map((item) =>
          item.kind === "task" ? (
            <TaskCard
              alone
              card={item.card}
              key={item.id}
              onAnswered={thenWrite(refresh)}
              onDismiss={thenWrite(() => dismiss(item.id))}
            />
          ) : (
            <div className={`talk__line talk__line--${item.kind}`} key={item.id}>
              {item.picture ? <img alt={t("agent.image.sent")} src={item.picture} /> : null}
              {item.text ? <MessageText markdown={item.kind === "character"} text={item.text} /> : null}
            </div>
          ),
        )}
        {pending ? (
          <div aria-label={t("quickTalk.thinking", { name: title })} className="talk__thinking" role="status">
            <i />
            <i />
            <i />
          </div>
        ) : null}
        {failed ? (
          <div className="talk__failed" role="alert">
            <p>{failed.error instanceof PictureError ? t(failed.error.key) : formatPlatformError(failed.error, t)}</p>
            {platformErrorCode(failed.error) === "llm_config_incomplete" ? (
              <Button onClick={onConnectAi}>{t("quickChat.needAi.action")}</Button>
            ) : (
              <Button onClick={thenWrite(retry)}>{t("common.retry")}</Button>
            )}
          </div>
        ) : null}
      </div>
      {runtime.snapshot && items.length && isAgentUnready(runtime.snapshot) ? (
        <div className="talk__notice">
          <AgentPreparation
            onPrepare={() => runtime.apply.mutate()}
            pending={runtime.apply.isPending}
            snapshot={runtime.snapshot}
          />
        </div>
      ) : null}
      {needsUser(runtime) ? (
        <div className="talk__notice">
          <AgentRuntimeNotices runtime={runtime} />
        </div>
      ) : null}
      <TalkComposer input={input} onSend={thenWrite(send)} pending={pending} />
    </div>
  );
}
