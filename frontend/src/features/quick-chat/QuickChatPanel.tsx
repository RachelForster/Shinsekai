import { useRef, useState } from "react";
import { MessageCircle } from "lucide-react";

import { formatCharacterDisplayName, useI18n } from "../../shared/i18n";
import type { MessageKey } from "../../shared/i18n";
import type { Character, ChatSnapshot } from "../../shared/platform/types";
import { isSelfPersonaCharacter } from "../../shared/playerCharacterOptions";
import { Button, Mascot, TextArea } from "../../shared/ui";
import type { ChatInitializationService } from "../chat-startup/useChatInitialization";
import { CharacterCast } from "./CharacterCast";
import { useQuickChatLaunch } from "./useQuickChatLaunch";
import "./QuickChatPanel.css";

const IDEA_KEYS = [
  "quickChat.idea.hello",
  "quickChat.idea.day",
  "quickChat.idea.company",
] as const satisfies readonly MessageKey[];

/** The slim panel shows one row of people until all of them are asked for. */
const COMPACT_LIMIT = 7;

interface QuickChatPanelProps {
  /** Without the AI nobody can answer, so connecting it comes first. */
  aiReady: boolean;
  characters: readonly Character[];
  /** Slim, for a page that has something else to show below. */
  compact?: boolean;
  initialization: ChatInitializationService;
  onConnectAi: () => void;
  onFindCharacter: () => void;
  onSelect?: (name: string) => void;
  /** The chat runs and has the first sentence; its window is not open yet. */
  onStarted?: (snapshot: ChatSnapshot) => void;
  openChat: (snapshot: ChatSnapshot) => Promise<void>;
  /** Names of the characters talked to last, newest first. They lead the row. */
  recent?: readonly string[];
  selected?: string;
  /** Kept by the page: the panel comes and goes while it is being written. */
  sentence: string;
  onSentenceChange: (sentence: string) => void;
  title?: string;
}

function orderByRecent(characters: readonly Character[], recent: readonly string[]): Character[] {
  const rank = (character: Character) => {
    const index = recent.indexOf(character.name);
    return index < 0 ? recent.length : index;
  };
  return [...characters].sort((left, right) => rank(left) - rank(right));
}

/** One row of people that always has the picked one in it. */
function firstRow(people: readonly Character[], current: Character): readonly Character[] {
  const row = people.slice(0, COMPACT_LIMIT);
  return row.includes(current) ? row : [...row.slice(0, -1), current];
}

/** Pick someone, type the first sentence, and the chat starts with it. */
export function QuickChatPanel({
  aiReady,
  characters,
  compact = false,
  initialization,
  onConnectAi,
  onFindCharacter,
  onSelect,
  onSentenceChange,
  onStarted,
  openChat,
  recent = [],
  selected,
  sentence,
  title,
}: QuickChatPanelProps) {
  const { t } = useI18n();
  const { blocked, pending, start } = useQuickChatLaunch({ initialization, onStarted, openChat });
  const [picked, setPicked] = useState("");
  const [everyone, setEveryone] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const people = orderByRecent(
    characters.filter((character) => !isSelfPersonaCharacter(character)),
    recent,
  );
  const wanted = selected || picked;
  const current = people.find((character) => character.name === wanted) ?? people[0];
  const className = `quick-chat${compact ? " quick-chat--compact" : ""}`;

  if (!current || !aiReady) {
    const missing = current ? "needAi" : "needCharacter";
    return (
      <section aria-label={t("quickChat.title")} className={`${className} quick-chat--missing`}>
        {compact ? null : <Mascot className="quick-chat__mascot" mood="waiting" />}
        <div className="quick-chat__missing-text">
          <h2>{t(`quickChat.${missing}.title`)}</h2>
          <p>{t(`quickChat.${missing}.body`)}</p>
        </div>
        <Button onClick={current ? onConnectAi : onFindCharacter} variant="primary">
          {t(`quickChat.${missing}.action`)}
        </Button>
      </section>
    );
  }

  const name = formatCharacterDisplayName(current, t);
  const disabled = blocked || pending;
  const canFold = compact && people.length > COMPACT_LIMIT;
  const submit = async () => {
    if (disabled) return;
    if (await start(current.name, sentence.trim())) onSentenceChange("");
  };

  return (
    <section aria-label={t("quickChat.title")} className={className}>
      <div className="quick-chat__header">
        <h2 className="quick-chat__title">{title ?? t("quickChat.title")}</h2>
        {canFold && (
          <Button aria-expanded={everyone} onClick={() => setEveryone(!everyone)} variant="ghost">
            {everyone ? t("quickChat.fewer") : t("quickChat.everyone", { count: people.length })}
          </Button>
        )}
      </div>
      <CharacterCast
        characters={canFold && !everyone ? firstRow(people, current) : people}
        disabled={pending}
        label={t("quickChat.pick")}
        onPick={(next, byPointer) => {
          setPicked(next);
          onSelect?.(next);
          if (byPointer) {
            setEveryone(false);
            inputRef.current?.focus();
          }
        }}
        selected={current.name}
        variant="row"
      />
      <form
        className="quick-chat__composer"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <TextArea
          aria-label={t("quickChat.message")}
          className="quick-chat__input"
          disabled={pending}
          onChange={(event) => onSentenceChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submit();
            }
          }}
          placeholder={t("quickChat.placeholder", { name })}
          ref={inputRef}
          rows={compact ? 1 : 3}
          value={sentence}
        />
        <Button
          className="quick-chat__start"
          disabled={disabled}
          icon={<MessageCircle aria-hidden className="button__icon" />}
          type="submit"
          variant="primary"
        >
          {t("quickChat.start")}
        </Button>
      </form>
      {blocked ? (
        <p className="quick-chat__note" role="status">
          {t("quickChat.busy")}
        </p>
      ) : compact ? null : (
        <div className="quick-chat__ideas">
          {IDEA_KEYS.map((key) => (
            <button
              className="quick-chat__idea"
              disabled={pending}
              key={key}
              onClick={() => {
                onSentenceChange(t(key));
                inputRef.current?.focus();
              }}
              type="button"
            >
              {t(key)}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
