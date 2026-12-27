import { useState } from "react";

import { useOptionalI18n } from "../../shared/i18n";
import { testRemotePcBridge } from "../../shared/platform/standalone";
import { Button, TextInput } from "../../shared/ui";
import { lanErrorText } from "./pcConnectionView";
import type { PcConnection } from "./usePcConnection";

/** Connects to a computer by its address on the same network. */
export function LanAddressForm({ connection }: { connection: PcConnection }) {
  const { t } = useOptionalI18n();
  const [url, setUrl] = useState(connection.config.url);
  const [token, setToken] = useState(connection.config.token);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ message: string; ok: boolean } | null>(null);

  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      setResult({ message: (await testRemotePcBridge({ bridgeUrl: url, token })).message, ok: true });
    } catch (error) {
      setResult({ message: lanErrorText(error, t), ok: false });
    } finally {
      setTesting(false);
    }
  };

  return (
    <>
      <label className="pc-connect__field">
        <span>{t("ops.runtime.pcAddressLabel")}</span>
        <TextInput
          inputMode="url"
          onChange={(event) => setUrl(event.target.value)}
          placeholder="http://192.168.1.100:8787"
          value={url}
        />
      </label>
      <label className="pc-connect__field">
        <span>{t("ops.runtime.pcTokenLabel")}</span>
        <TextInput
          autoComplete="off"
          onChange={(event) => setToken(event.target.value)}
          placeholder={t("ops.runtime.pcTokenPlaceholder")}
          type="password"
          value={token}
        />
      </label>
      {result ? (
        <p className="pc-connect__result" data-tone={result.ok ? "ok" : "danger"} role={result.ok ? "status" : "alert"}>
          {result.message}
        </p>
      ) : null}
      <div className="pc-connect__form-actions">
        <Button disabled={testing} onClick={() => void test()} type="button">
          {t(testing ? "ops.runtime.testing" : "ops.runtime.testAndFetchChars")}
        </Button>
        <Button onClick={() => void connection.switchMode("remote-pc", url, token)} type="button" variant="primary">
          {t("remoteP2p.mobile.connectButton")}
        </Button>
      </div>
    </>
  );
}
