import { Fragment, type HTMLAttributes, type MouseEvent } from "react";

import { useI18n } from "../../../shared/i18n";
import type { ChatHistoryEntry } from "../../../shared/platform/types";
import { Button } from "../../../shared/ui";
import { HistoryEntryCard } from "./HistoryEntryCard";
import { historyEntryDay, type HistoryRowItem } from "./historyEntries";

interface HistoryEntryListProps {
  anchorId?: string | null;
  disabled: boolean;
  hiddenOlderCount: number;
  listProps?: HTMLAttributes<HTMLDivElement>;
  multi: boolean;
  onReplayVoice: (voiceId: string) => void;
  onRevert: (userIndex: number) => void;
  onSaveVoice: (voiceId: string) => void;
  onSelect?: (event: MouseEvent<HTMLElement>, entryId: string) => void;
  onShowMore: () => void;
  roleLabels: Record<ChatHistoryEntry["role"], string>;
  rows: readonly HistoryRowItem[];
  selected: ReadonlySet<string>;
}

/** The messages of the history panel, with a heading wherever the day changes. */
export function HistoryEntryList({
  anchorId,
  disabled,
  hiddenOlderCount,
  listProps,
  multi,
  onReplayVoice,
  onRevert,
  onSaveVoice,
  onSelect,
  onShowMore,
  roleLabels,
  rows,
  selected,
}: HistoryEntryListProps) {
  const { t } = useI18n();
  let lastDay = "";

  return (
    <div className="chat-history__list" data-multi={multi || undefined} {...listProps}>
      {hiddenOlderCount > 0 ? (
        <Button className="chat-history__show-more" onClick={onShowMore}>
          {t("chat.history.showMore", { count: hiddenOlderCount })}
        </Button>
      ) : null}
      {rows.map(({ dialog, entry, localTime, originalIndex }) => {
        const day = historyEntryDay(entry);
        const dayHeading = day && day !== lastDay ? day : "";
        lastDay = day || lastDay;
        return (
          <Fragment key={entry.id}>
            {dayHeading ? <p className="chat-history__day">{dayHeading}</p> : null}
            <HistoryEntryCard
              anchored={Boolean(anchorId) && anchorId === entry.id}
              checked={selected.has(entry.id)}
              dialog={dialog}
              disabled={disabled}
              entry={entry}
              localTime={localTime}
              multi={multi}
              onReplayVoice={onReplayVoice}
              onRevert={onRevert}
              onSaveVoice={onSaveVoice}
              onSelect={onSelect}
              originalIndex={originalIndex}
              roleLabel={roleLabels[entry.role]}
            />
          </Fragment>
        );
      })}
    </div>
  );
}
