import { Download, PlugZap } from "lucide-react";

import type { Character } from "../../entities/config/types";
import { useOptionalI18n } from "../../shared/i18n";
import type { MobileConnectionMode } from "../../shared/platform/runtimeTarget";
import { Button, TextInput } from "../../shared/ui";

interface LanBridgePanelProps {
  connectionMode: MobileConnectionMode;
  lanActive: boolean;
  onApplyConnectionMode: (nextMode: MobileConnectionMode) => Promise<void>;
  onChangeToken: (value: string) => void;
  onChangeUrl: (value: string) => void;
  onTestRemoteBridge: () => Promise<void>;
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
  remoteStatusMsg,
  remoteToken,
  remoteUrl,
  testingRemote,
}: LanBridgePanelProps) {
  const { t } = useOptionalI18n();

  return (
    <>
      <p className="runtime-mode-dialog__hint">
        {lanActive ? t("ops.runtime.pcHintActive") : t("ops.runtime.pcHintIdle")}
      </p>

      <div className="runtime-mode-dialog__grid">
        <label className="runtime-mode-dialog__field runtime-mode-dialog__field--full">
          <span>{t("ops.runtime.pcAddressLabel")}</span>
          <TextInput
            onChange={(e) => onChangeUrl(e.target.value)}
            placeholder="http://192.168.1.100:8787"
            value={remoteUrl}
          />
        </label>
        <label className="runtime-mode-dialog__field runtime-mode-dialog__field--full">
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

      {remoteStatusMsg ? <p className="runtime-mode-dialog__hint">{remoteStatusMsg}</p> : null}

      <div className="runtime-mode-dialog__actions">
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
    </>
  );
}

interface RemoteCharactersListProps {
  characters: Character[];
  onSyncCharacter: (name: string) => Promise<void>;
  syncingCharName: string | null;
}

export function RemoteCharactersList({ characters, onSyncCharacter, syncingCharName }: RemoteCharactersListProps) {
  const { t } = useOptionalI18n();
  if (characters.length === 0) {
    return null;
  }

  return (
    <div className="runtime-mode-dialog__char-list">
      {characters.map((char) => (
        <div className="runtime-mode-dialog__char-item" key={char.name}>
          <div>
            <strong>{char.name}</strong>
            <span className="runtime-mode-dialog__char-meta">
              {t("ops.runtime.charSpriteCount", { count: char.sprites?.length ?? 0 })}
            </span>
          </div>
          <Button
            disabled={syncingCharName === char.name}
            icon={<Download aria-hidden className="button__icon" />}
            onClick={() => void onSyncCharacter(char.name)}
            type="button"
          >
            {syncingCharName === char.name ? t("ops.runtime.cachingCharacter") : t("ops.runtime.cacheCharacter")}
          </Button>
        </div>
      ))}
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
    <details className="runtime-mode-dialog__details">
      <summary>{t("remoteP2p.mobile.customRelaySummary")}</summary>
      <div className="runtime-mode-dialog__grid">
        <label className="runtime-mode-dialog__field runtime-mode-dialog__field--full">
          <span>{t("remoteP2p.desktop.bootstrapUrlLabel")}</span>
          <TextInput
            onChange={(e) => onChangeBootstrapUrl(e.target.value)}
            placeholder={t("remoteP2p.desktop.bootstrapUrlPlaceholder")}
            value={bootstrapUrl}
          />
        </label>
        <label className="runtime-mode-dialog__checkbox runtime-mode-dialog__field--full">
          <input
            checked={customRelayEnabled}
            onChange={(e) => onChangeCustomRelayEnabled(e.target.checked)}
            type="checkbox"
          />
          <span>{t("remoteP2p.desktop.customRelayEnabledLabel")}</span>
        </label>
        {customRelayEnabled ? (
          <>
            <label className="runtime-mode-dialog__field">
              <span>{t("remoteP2p.desktop.customRelayUrlLabel")}</span>
              <TextInput
                onChange={(e) => onChangeCustomRelayUrl(e.target.value)}
                placeholder="https://www.dreemurr.com.cn/shinsekai/service/"
                value={customRelayUrl}
              />
            </label>
            <label className="runtime-mode-dialog__field">
              <span>{t("remoteP2p.desktop.customRelayQuicPortLabel")}</span>
              <TextInput
                onChange={(e) => onChangeCustomRelayQuicPort(e.target.value)}
                placeholder="7842"
                value={customRelayQuicPort}
              />
            </label>
          </>
        ) : null}
        <div className="runtime-mode-dialog__field--full">
          <Button onClick={onSave} type="button">
            {t("remoteP2p.mobile.saveCustomRelay")}
          </Button>
        </div>
      </div>
    </details>
  );
}
