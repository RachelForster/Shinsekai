import { useEffect, useState } from "react";

import { useI18n } from "../../../shared/i18n";
import { isRemotePcActive, RUNTIME_MODE_CHANGE_EVENT } from "../../../shared/platform/runtimeTarget";
import { RemotePcConnectionTab } from "../../runtime-mode/RemotePcConnectionTab";
import { DesktopBackgroundSection } from "../DesktopBackgroundSection";
import { DesktopRuntimeSection } from "../DesktopRuntimeSection";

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
