import { useI18n } from "../../../shared/i18n";
import { isTauriDesktop } from "../../../shared/desktop/desktopApi";
import { definePageSection } from "../../../shared/ui";
import { P2pPairingPanel } from "../../mobile-access/P2pPairingPanel";
import type { SystemSettingsPageContext } from "../systemSettingsContext";

export function DesktopRemoteAccessSection() {
  const { t } = useI18n();
  if (!isTauriDesktop()) {
    return null;
  }
  return (
    <section className="section page-section-anchor" id="system-remote-access">
      <div className="section__header">
        <div>
          <h2 className="section__title">{t("remoteP2p.section.title")}</h2>
          <p className="page__subtitle">{t("remoteP2p.section.subtitle")}</p>
        </div>
      </div>
      <P2pPairingPanel />
    </section>
  );
}

export const pageSection = definePageSection<SystemSettingsPageContext>({
  Component: DesktopRemoteAccessSection,
  id: "system-remote-access",
  isVisible: () => isTauriDesktop(),
  navLabelKey: "remoteP2p.section.navTitle",
  order: 25,
});
