import { BookOpen, Gamepad2, MessageCircle, ScrollText } from "lucide-react";
import { useI18n } from "../../shared/i18n";
import type { ConversationSummary } from "../../shared/platform/types";
import "./ConversationTypeBadge.css";

export function ConversationTypeBadge({
  isPluginBehavior = false,
  kind,
  label,
}: {
  isPluginBehavior?: boolean;
  kind: ConversationSummary["kind"];
  label?: string;
}) {
  const { t } = useI18n();
  const Icon = isPluginBehavior
    ? Gamepad2
    : kind === "story"
      ? BookOpen
      : kind === "novel"
        ? ScrollText
        : MessageCircle;
  const labelKey =
    kind === "story" ? "conversation.story" : kind === "novel" ? "conversation.novel" : "conversation.normal";
  const badgeVariant = isPluginBehavior ? "plugin" : kind;
  return (
    <span className={`conversation-type-badge conversation-type-badge--${badgeVariant}`}>
      <Icon size={13} aria-hidden="true" />
      {label || t(labelKey)}
    </span>
  );
}
