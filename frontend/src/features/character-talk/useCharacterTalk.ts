import { useCallback, useEffect, useRef, useState } from "react";

import { isTerminal } from "../../entities/agent/events";
import { agentApi } from "../../entities/agent/repository";
import { PictureError } from "../agent/pictureMessage";
import { useChatTaskCards, type ChatTaskCard } from "../chat-stage/task-cards/useChatTaskCards";

/** What the user says. */
export interface TalkLine {
  /** Makes the text that is sent, where it is not the line itself. */
  compose?: () => Promise<string>;
  /** A small preview of the picture that goes with it. */
  picture?: string;
  /** What the user typed. Only this can ask the character to remember something, not a picture. */
  text: string;
}

export type TalkItem =
  | { id: number; kind: "character" | "user"; picture?: string; text: string }
  | { card: ChatTaskCard; id: string; kind: "task" };

type Entry = Exclude<TalkItem, { kind: "task" }> | { id: string; kind: "task" };

const wording = (line: TalkLine) => line.compose?.() ?? Promise.resolve(line.text);

/** A line that got no answer is not known to the character, so it goes along with the next one. */
function together({ error, line }: { error: unknown; line: TalkLine }, next: TalkLine): TalkLine {
  // A picture nobody could read would fail again; what was written with it still goes.
  const unsaid = error instanceof PictureError ? { text: line.text } : line;
  return {
    compose: async () => [await wording(unsaid), await wording(next)].filter(Boolean).join("\n"),
    text: [line.text, next.text].filter(Boolean).join("\n"),
  };
}

/**
 * One conversation of the small window: its lines, and each job where it was handed over.
 * A job's result is told by the character as soon as it is there.
 */
export function useCharacterTalk({ name, onNews, open }: { name: string; onNews: () => void; open: boolean }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<{ error: unknown; line: TalkLine } | null>(null);
  const { cards, refresh } = useChatTaskCards({ source: "listTalkTasks", watching: open || pending });
  const started = useRef(false);
  const left = useRef(false);
  /** The name it began with: the same character under a new name is the same conversation. */
  const partner = useRef(name);
  /** Jobs that have had their place, or belong to the conversation before this one. */
  const known = useRef(new Set<string>());
  const lines = useRef(0);
  const told = useRef(new Set<string>());
  const news = useRef(onNews);
  news.current = open ? () => undefined : onNews;

  const add = useCallback((kind: "character" | "user", { picture, text }: TalkLine) => {
    lines.current += 1;
    const id = lines.current;
    setEntries((all) => [...all, { id, kind, picture, text }]);
    if (kind === "character") news.current();
  }, []);

  const ask = async (line: TalkLine) => {
    setFailed(null);
    setPending(true);
    let text: string;
    try {
      text = await wording(line);
    } catch (error) {
      setFailed({ error, line });
      setPending(false);
      news.current();
      return;
    }
    // Describing a picture takes a while; the user may be in another conversation by now.
    if (left.current) return;
    const fresh = !started.current;
    if (fresh) partner.current = name;
    started.current = true;
    refresh();
    try {
      const { reply } = await agentApi().talkToCharacter({ fresh, name: partner.current, text, typed: line.text });
      if (reply) add("character", { text: reply });
    } catch (error) {
      // The picture is in words by now; said again, it is not looked at a second time.
      setFailed({ error, line: { compose: async () => text, text: line.text } });
      news.current();
    }
    setPending(false);
    refresh();
  };

  // A job takes its place in the conversation when it first shows up. What is there before the
  // first line belongs to an earlier conversation.
  useEffect(() => {
    const added = cards.filter((card) => !known.current.has(card.rootTaskId));
    added.forEach((card) => known.current.add(card.rootTaskId));
    if (started.current && added.length)
      setEntries((all) => [...all, ...added.map((card) => ({ id: card.rootTaskId, kind: "task" as const }))]);
  }, [cards]);

  const items = entries.flatMap<TalkItem>((entry) => {
    if (entry.kind !== "task") return [entry];
    const card = cards.find((item) => item.rootTaskId === entry.id);
    return card ? [{ ...entry, card }] : [];
  });
  const jobs = items.flatMap((item) => (item.kind === "task" ? [item.card] : []));

  const finished = pending
    ? undefined
    : jobs.find((job) => isTerminal(job.head.status) && !told.current.has(job.head.taskId))?.head.taskId;
  useEffect(() => {
    if (!finished) return;
    told.current.add(finished);
    setPending(true);
    agentApi()
      .tellTalkResult(finished)
      .then(({ reply }) => reply && add("character", { text: reply }))
      .catch(() => news.current()) // The card shows the result all the same.
      .finally(() => setPending(false));
  }, [add, finished]);

  const asks = jobs.some((job) => !isTerminal(job.head.status) && job.transcript?.input);
  useEffect(() => {
    if (asks) news.current();
  }, [asks]);

  // Leaving the conversation leaves its jobs, also one that is only now being handed over.
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      news.current = () => undefined;
      if (!started.current) return;
      agentApi()
        .leaveTalk()
        .catch(() => undefined);
    };
  }, []);

  return {
    dismiss: (rootTaskId: string) => setEntries((all) => all.filter((entry) => entry.id !== rootTaskId)),
    failed,
    items,
    pending,
    refresh,
    retry: () => {
      if (failed && !pending) void ask(failed.line);
    },
    send: (line: TalkLine) => {
      add("user", line);
      void ask(failed ? together(failed, line) : line);
    },
  };
}
