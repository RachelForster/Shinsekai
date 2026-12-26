import { MonitorPlay, QrCode, Square } from "lucide-react";

import { useI18n } from "../../shared/i18n";
import { Button } from "../../shared/ui";
import type { ActiveConversation } from "./useActiveConversation";

/** The wide-screen banner for the chat that is running now. The phone shows the same chat as a card of its own. */
export function ActiveConversationPanel({ active }: { active: ActiveConversation }) {
  const { t } = useI18n();
  const { busy } = active;

  if (!active.active) return null;

  return (
    <section className="conversation-library__active" aria-label={t("conversation.activeTitle")}>
      <div className="conversation-library__active-info">
        <h2>{t("conversation.activeName", { title: active.conversation?.title || t("conversation.untitled") })}</h2>
        <p role="status">{t(busy ? "conversation.ending" : "conversation.activeHint")}</p>
      </div>
      <div className="conversation-library__active-actions">
        {active.mobileAccessEnabled && (
          <Button disabled={busy} icon={<QrCode aria-hidden className="button__icon" />} onClick={active.showQr}>
            {t("conversation.showQr")}
          </Button>
        )}
        <Button
          disabled={busy || !active.ready}
          icon={<MonitorPlay aria-hidden className="button__icon" />}
          onClick={() => void active.openChat()}
        >
          {t("conversation.openChat")}
        </Button>
        <Button
          disabled={busy || !active.ready}
          icon={<Square aria-hidden className="button__icon" />}
          onClick={active.requestEnd}
          variant="danger"
        >
          {t(busy ? "conversation.ending" : "conversation.endChat")}
        </Button>
      </div>
      {active.errorMessage && <p role="alert">{active.errorMessage}</p>}
      {active.refresh && <Button onClick={active.refresh}>{t("common.refresh")}</Button>}
    </section>
  );
}
