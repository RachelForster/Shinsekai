import { MessageSquareText } from "lucide-react";

import { useI18n, type TranslateFn } from "../../../shared/i18n";
import type { ImForwardItem, ImForwardSegmentData } from "../../../shared/platform/types";

const LEGACY_FORWARD_PREFIX = /^\[(?:Forward|Forwarded chat):\s*([^\]]+)\]/;

function formatForwardEntryPreview(entry: ImForwardItem, t: TranslateFn): string {
  if (entry.forward) {
    return `[${t("im.forward.cardTitle", { title: entry.forward.title })}]`;
  }
  const match = LEGACY_FORWARD_PREFIX.exec(entry.text);
  if (match?.[1]) {
    return `[${t("im.forward.cardTitle", { title: match[1].trim() })}]`;
  }
  return entry.text;
}

export interface ImForwardCardProps {
  data: ImForwardSegmentData;
  nested?: boolean;
  onOpen: (data: ImForwardSegmentData) => void;
}

export function ImForwardCard({ data, nested = false, onOpen }: ImForwardCardProps) {
  const { t } = useI18n();
  const previewItems = data.items.slice(0, 3);
  const cardClass = nested ? "im-forward-card im-forward-card--nested" : "im-forward-card";

  return (
    <button className={cardClass} data-no-marquee="" onClick={() => onOpen(data)} type="button">
      <div className="im-forward-card__header">
        <MessageSquareText aria-hidden size={14} />
        <span>{t("im.forward.cardTitle", { title: data.title })}</span>
      </div>
      <div className="im-forward-card__preview">
        {previewItems.map((entry, idx) => (
          <p className="im-forward-card__line" key={`${entry.sender}:${idx}`}>
            <strong>{entry.sender}:</strong> {formatForwardEntryPreview(entry, t)}
          </p>
        ))}
      </div>
      <div className="im-forward-card__footer">{t("im.forward.cardFooter", { count: data.items.length })}</div>
    </button>
  );
}
