import { useState } from "react";

import {
  isAndroidFloatingAutoOnLeave,
  isAndroidFloatingAutoSupported,
  setAndroidFloatingAutoOnLeave,
} from "../../../../shared/desktop/androidNativeBridge";
import { useI18n } from "../../../../shared/i18n";
import { Switch } from "../../../../shared/ui";

/** Android only: show the floating avatar by itself when the user leaves the app, like a call bubble. */
export function ChatConfigFloatingSection() {
  const { t } = useI18n();
  const [supported] = useState(isAndroidFloatingAutoSupported);
  const [enabled, setEnabled] = useState(isAndroidFloatingAutoOnLeave);

  if (!supported) {
    return null;
  }

  return (
    <section className="chat-config-dialog__section">
      <h3 className="chat-config-dialog__section-title">{t("chat.config.sectionFloating")}</h3>
      <div className="chat-config-dialog__row chat-config-dialog__checkbox-row">
        <label className="chat-config-dialog__label" htmlFor="chat-config-floating-auto">
          {t("chat.config.floatingAutoOnLeave")}
        </label>
        <Switch
          checked={enabled}
          className="chat-config-dialog__switch"
          id="chat-config-floating-auto"
          onChange={(event) => {
            const next = event.target.checked;
            setAndroidFloatingAutoOnLeave(next);
            // The native side keeps the choice; read it back in case the permission screen was opened instead.
            setEnabled(next ? isAndroidFloatingAutoOnLeave() : false);
          }}
        />
      </div>
      <p className="chat-config-dialog__help">{t("chat.config.floatingAutoOnLeaveHelp")}</p>
    </section>
  );
}
