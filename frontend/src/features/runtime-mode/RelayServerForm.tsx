import { useState } from "react";

import { useOptionalI18n } from "../../shared/i18n";
import { getRemoteBridgeConfig, saveRemoteBridgeConfig } from "../../shared/platform/runtimeTarget";
import { Button, Switch, TextInput, useToast } from "../../shared/ui";

const DEFAULT_QUIC_PORT = 7842;

function parsePort(value: string): number {
  const port = Number.parseInt(value.trim(), 10);
  return Number.isFinite(port) && port >= 0 && port <= 65535 ? port : DEFAULT_QUIC_PORT;
}

/** Which server passes the data on when the phone and the computer cannot reach each other directly. */
export function RelayServerForm({ onSaved }: { onSaved: () => void }) {
  const { t } = useOptionalI18n();
  const { showToast } = useToast();
  const [initial] = useState(getRemoteBridgeConfig);
  const [bootstrapUrl, setBootstrapUrl] = useState(initial.bootstrapUrl ?? "");
  const [enabled, setEnabled] = useState(Boolean(initial.customRelayEnabled));
  const [url, setUrl] = useState(initial.customRelayUrl ?? "");
  const [port, setPort] = useState(String(initial.customRelayQuicPort ?? DEFAULT_QUIC_PORT));

  const save = () => {
    saveRemoteBridgeConfig({
      bootstrapUrl: bootstrapUrl.trim(),
      customRelayEnabled: enabled,
      customRelayQuicPort: parsePort(port),
      customRelayUrl: url.trim(),
    });
    onSaved();
    showToast({ kind: "success", title: t("remoteP2p.desktop.savedSuccess") });
  };

  return (
    <>
      <label className="pc-connect__field">
        <span>{t("remoteP2p.desktop.bootstrapUrlLabel")}</span>
        <TextInput
          onChange={(event) => setBootstrapUrl(event.target.value)}
          placeholder={t("remoteP2p.desktop.bootstrapUrlPlaceholder")}
          value={bootstrapUrl}
        />
      </label>
      <Switch checked={enabled} className="pc-connect__switch" onChange={(event) => setEnabled(event.target.checked)}>
        {t("remoteP2p.mobile.useOwnRelay")}
      </Switch>
      {enabled ? (
        <>
          <label className="pc-connect__field">
            <span>{t("remoteP2p.desktop.customRelayUrlLabel")}</span>
            <TextInput
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://www.dreemurr.com.cn/shinsekai/service/"
              value={url}
            />
          </label>
          <label className="pc-connect__field">
            <span>{t("remoteP2p.desktop.customRelayQuicPortLabel")}</span>
            <TextInput
              inputMode="numeric"
              onChange={(event) => setPort(event.target.value)}
              placeholder={String(DEFAULT_QUIC_PORT)}
              value={port}
            />
          </label>
        </>
      ) : null}
      <div className="pc-connect__form-actions">
        <Button onClick={save} type="button" variant="primary">
          {t("common.save")}
        </Button>
      </div>
    </>
  );
}
