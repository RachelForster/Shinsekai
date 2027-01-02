import { RefreshCw } from "lucide-react";

import { useSubscriptions } from "../../../entities/agent/useSubscriptions";
import { openExternal } from "../../../entities/files/repository";
import { SubscriptionList } from "../../../modules/subscription-usage";
import { useI18n } from "../../../shared/i18n";
import {
  getRuntimeTarget,
  isDesktopOnlyFeaturesHidden,
  isRemotePcActive,
} from "../../../shared/platform/runtimeTarget";
import { AsyncButton, definePageSection, type PageSectionProps } from "../../../shared/ui";
import type { ApiSettingsPageContext } from "../apiSettingsContext";
import "./ApiAssistantsPanel.css";

/** The makers' own pages about installing their program. */
const INSTALL_GUIDES: Readonly<Record<string, string>> = {
  antigravity: "https://antigravity.google/docs/cli",
  claude: "https://code.claude.com/docs/en/quickstart",
  codex: "https://developers.openai.com/codex/cli",
  cursor: "https://cursor.com/cli",
  dsh: "https://www.npmjs.com/package/@deepseek-ai/dsh",
};

export function ApiAssistantsPanel({ id }: Pick<PageSectionProps<ApiSettingsPageContext>, "id">) {
  const { language, t } = useI18n();
  const { failed, items, refresh, signIn, signOut } = useSubscriptions({ enabled: true });
  // The sign-in window opens on the computer, where somebody holding a phone would not see it.
  const atComputer = getRuntimeTarget() !== "mobile" && !isRemotePcActive();
  const checking = items.some((item) => item.checking);
  return (
    <section className="section assistants-panel page-section-anchor" id={id}>
      <div className="section__header">
        <h2 className="section__title">{t("subscription.title")}</h2>
        <AsyncButton
          icon={<RefreshCw aria-hidden className="button__icon" />}
          loading={checking}
          onClick={() => refresh()}
        >
          {t(checking ? "subscription.state.checking" : "subscription.refreshAll")}
        </AsyncButton>
      </div>
      <p className="section__description">{t("subscription.settings.description")}</p>
      {failed ? <p role="alert">{t("subscription.settings.failed")}</p> : null}
      <SubscriptionList
        items={items}
        locale={language.replace("_", "-")}
        onRefresh={refresh}
        onSignIn={atComputer ? signIn : undefined}
        onSignOut={atComputer ? signOut : undefined}
        renderActions={(item) =>
          item.checkedAt && !item.installed && INSTALL_GUIDES[item.kind] ? (
            <button
              className="subscription-button"
              onClick={() => void openExternal(INSTALL_GUIDES[item.kind])}
              type="button"
            >
              {t("subscription.settings.guide")}
            </button>
          ) : null
        }
        t={t}
      />
    </section>
  );
}

export const pageSection = definePageSection<ApiSettingsPageContext>({
  Component: ApiAssistantsPanel,
  id: "api-assistants",
  isVisible: () => !isDesktopOnlyFeaturesHidden(),
  navLabelKey: "subscription.title",
  order: 95,
});
