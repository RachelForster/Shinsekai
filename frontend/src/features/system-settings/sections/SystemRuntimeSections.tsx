import { useEffect, useState } from "react";

import { isTauriDesktop } from "../../../shared/desktop/desktopApi";
import { useI18n } from "../../../shared/i18n";
import { isRemotePcActive, RUNTIME_MODE_CHANGE_EVENT } from "../../../shared/platform/runtimeTarget";
import { definePageSections } from "../../../shared/ui";
import { RemotePcConnectionTab } from "../../runtime-mode/RemotePcConnectionTab";
import { DesktopBackgroundSection } from "../DesktopBackgroundSection";
import { DesktopRuntimeSection } from "../DesktopRuntimeSection";
import type { SystemSettingsPageContext } from "../systemSettingsContext";

export function SystemDesktopRuntimeSection() {
  return <DesktopRuntimeSection />;
}

export function SystemDesktopBackgroundSection() {
  return <DesktopBackgroundSection />;
}

export function SystemCrossPlatformSection() {
  const { t } = useI18n();
  const [remoteActive, setRemoteActive] = useState(() => isRemotePcActive());

  useEffect(() => {
    const sync = () => setRemoteActive(isRemotePcActive());
    window.addEventListener(RUNTIME_MODE_CHANGE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(RUNTIME_MODE_CHANGE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  return (
    <section className="section page-section-anchor" id="system-cross-platform">
      <div className="section__header">
        <div>
          <h2 className="section__title">{t("ops.runtime.tabRemoteIdle")}</h2>
          <p className="page__subtitle">
            {remoteActive ? t("ops.system.crossPlatformRemote") : t("ops.system.crossPlatformMobile")}
          </p>
        </div>
      </div>
      <RemotePcConnectionTab />
    </section>
  );
}

export const pageSections = definePageSections<SystemSettingsPageContext>([
  {
    Component: SystemDesktopRuntimeSection,
    id: "system-runtime",
    isVisible: () => isTauriDesktop(),
    navLabelKey: "system.runtime.title",
    order: 10,
  },
  {
    Component: SystemDesktopBackgroundSection,
    id: "system-background",
    isVisible: () => isTauriDesktop(),
    navLabelKey: "desktop.background.title",
    order: 20,
  },
  {
    Component: SystemCrossPlatformSection,
    id: "system-cross-platform",
    isVisible: (ctx) => ctx.showCrossPlatformCard,
    navLabelKey: "ops.runtime.tabRemoteIdle",
    order: 30,
  },
]);
