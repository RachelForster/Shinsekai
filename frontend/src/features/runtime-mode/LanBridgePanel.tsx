import { PlugZap } from "lucide-react";

import { useOptionalI18n } from "../../shared/i18n";
import type { MobileConnectionMode } from "../../shared/platform/runtimeTarget";
import { Button, Switch, TextInput } from "../../shared/ui";

interface LanBridgePanelProps {
  connectionMode: MobileConnectionMode;
  lanActive: boolean;
  onApplyConnectionMode: (nextMode: MobileConnectionMode) => Promise<void>;
  onChangeToken: (value: string) => void;
  onChangeUrl: (value: string) => void;
  onTestRemoteBridge: () => Promise<void>;
  remoteStatusKind: "ok" | "error" | null;
  remoteStatusMsg: string;
  remoteToken: string;
  remoteUrl: string;
  testingRemote: boolean;
}

export function LanBridgePanel({
  connectionMode,
  lanActive,
  onApplyConnectionMode,
  onChangeToken,
  onChangeUrl,
  onTestRemoteBridge,
  remoteStatusKind,
  remoteStatusMsg,
  remoteToken,
  remoteUrl,
  testingRemote,
}: LanBridgePanelProps) {
  const { t } = useOptionalI18n();

  return (
    <div className="pc-connect__stack">
      <div className="pc-connect__card">
        <div className="pc-connect__card-head">
          <div className="pc-connect__title-wrap">
            <span aria-hidden className="pc-connect__dot" data-state={lanActive ? "connected" : "idle"} />
            <strong>{t("remoteP2p.tab.lan")}</strong>
          </div>
          <span className="pc-connect__badge" data-state={lanActive ? "connected" : "idle"}>
            {lanActive ? t("remoteP2p.mobile.state.connected") : t("remoteP2p.mobile.state.idle")}
          </span>
        </div>
        <p className="pc-connect__hint">{lanActive ? t("ops.runtime.pcHintActive") : t("ops.runtime.pcHintIdle")}</p>
      </div>

      <div className="pc-connect__card">
        <div className="pc-connect__grid">
          <label className="pc-connect__field">
            <span>{t("ops.runtime.pcAddressLabel")}</span>
            <TextInput
              onChange={(e) => onChangeUrl(e.target.value)}
              placeholder="http://192.168.1.100:8787"
              value={remoteUrl}
            />
          </label>
          <label className="pc-connect__field">
            <span>{t("ops.runtime.pcTokenLabel")}</span>
            <TextInput
              autoComplete="off"
              onChange={(e) => onChangeToken(e.target.value)}
              placeholder={t("ops.runtime.pcTokenPlaceholder")}
              type="password"
              value={remoteToken}
            />
          </label>
        </div>

        {remoteStatusMsg ? (
          <p
            className="pc-connect__callout"
            data-tone={remoteStatusKind ?? "ok"}
            role={remoteStatusKind === "error" ? "alert" : "status"}
          >
            {remoteStatusMsg}
          </p>
        ) : null}

        <div className="pc-connect__actions">
          <Button
            disabled={testingRemote}
            icon={<PlugZap aria-hidden className="button__icon" />}
            onClick={() => void onTestRemoteBridge()}
            type="button"
          >
            {testingRemote ? t("ops.runtime.testing") : t("ops.runtime.testAndFetchChars")}
          </Button>
          {connectionMode === "remote-pc" || lanActive ? (
            <Button onClick={() => void onApplyConnectionMode("standalone")} type="button">
              {t("ops.runtime.switchToMobile")}
            </Button>
          ) : null}
          <Button onClick={() => void onApplyConnectionMode("remote-pc")} type="button" variant="primary">
            {t("ops.runtime.connectPcFull")}
          </Button>
        </div>
      </div>
    </div>
  );
}

interface RemoteRelayOverrideDetailsProps {
  bootstrapUrl: string;
  customRelayEnabled: boolean;
  customRelayQuicPort: string;
  customRelayUrl: string;
  onChangeBootstrapUrl: (value: string) => void;
  onChangeCustomRelayEnabled: (enabled: boolean) => void;
  onChangeCustomRelayQuicPort: (value: string) => void;
  onChangeCustomRelayUrl: (value: string) => void;
  onSave: () => void;
}

export function RemoteRelayOverrideDetails({
  bootstrapUrl,
  customRelayEnabled,
  customRelayQuicPort,
  customRelayUrl,
  onChangeBootstrapUrl,
  onChangeCustomRelayEnabled,
  onChangeCustomRelayQuicPort,
  onChangeCustomRelayUrl,
  onSave,
}: RemoteRelayOverrideDetailsProps) {
  const { t } = useOptionalI18n();

  return (
    <details className="pc-connect__details">
      <summary className="pc-connect__details-summary">{t("remoteP2p.mobile.customRelaySummary")}</summary>
      <div className="pc-connect__details-body">
        <label className="pc-connect__field">
          <span>{t("remoteP2p.desktop.bootstrapUrlLabel")}</span>
          <TextInput
            onChange={(e) => onChangeBootstrapUrl(e.target.value)}
            placeholder={t("remoteP2p.desktop.bootstrapUrlPlaceholder")}
            value={bootstrapUrl}
          />
        </label>
        <Switch checked={customRelayEnabled} onChange={(e) => onChangeCustomRelayEnabled(e.target.checked)}>
          {t("remoteP2p.desktop.customRelayEnabledLabel")}
        </Switch>
        {customRelayEnabled ? (
          <div className="pc-connect__grid pc-connect__grid--two">
            <label className="pc-connect__field">
              <span>{t("remoteP2p.desktop.customRelayUrlLabel")}</span>
              <TextInput
                onChange={(e) => onChangeCustomRelayUrl(e.target.value)}
                placeholder="https://www.dreemurr.com.cn/shinsekai/service/"
                value={customRelayUrl}
              />
            </label>
            <label className="pc-connect__field">
              <span>{t("remoteP2p.desktop.customRelayQuicPortLabel")}</span>
              <TextInput
                onChange={(e) => onChangeCustomRelayQuicPort(e.target.value)}
                placeholder="7842"
                value={customRelayQuicPort}
              />
            </label>
          </div>
        ) : null}
        <div className="pc-connect__actions">
          <Button onClick={onSave} type="button">
            {t("remoteP2p.mobile.saveCustomRelay")}
          </Button>
        </div>
      </div>
    </details>
  );
}
