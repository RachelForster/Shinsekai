import { Check, Copy, Download } from "lucide-react";
import { useEffect, useState } from "react";

import { useI18n } from "../../../../shared/i18n";
import { CHAT_THEME_SCHEMA, type ChatThemeManifest } from "../../../../shared/theme/chatTheme";
import { Button, Dialog, TextArea, useToast } from "../../../../shared/ui";

const THEME_ID_REGEX = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function ThemeJsonDialog({
  draft,
  onApplyManifest,
  onClose,
  open,
}: {
  draft: ChatThemeManifest | null;
  onApplyManifest: (next: ChatThemeManifest) => void;
  onClose: () => void;
  open: boolean;
}) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open && draft) {
      setText(JSON.stringify(draft, null, 2));
      setError("");
      setCopied(false);
    }
  }, [draft, open]);

  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        showToast({
          kind: "success",
          title: t("chat.theme.customizer.jsonAction"),
          message: t("chat.theme.customizer.jsonCopied"),
        });
      }
    } catch (err) {
      setError(String(err));
    }
  };

  const handleDownload = () => {
    const blob = new Blob([text], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${draft?.id || "theme"}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleApply = () => {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        setError(t("chat.theme.customizer.jsonSchemaError"));
        return;
      }
      const record = parsed as Record<string, unknown>;
      const schema = record.schema;
      const id = typeof record.id === "string" ? record.id.trim() : "";
      const nameObj =
        record.name && typeof record.name === "object" && !Array.isArray(record.name)
          ? (record.name as Record<string, unknown>)
          : null;
      const hasNonEmptyName = Boolean(
        nameObj && Object.values(nameObj).some((val) => typeof val === "string" && val.trim()),
      );
      if (schema !== CHAT_THEME_SCHEMA || !THEME_ID_REGEX.test(id) || !hasNonEmptyName) {
        setError(t("chat.theme.customizer.jsonSchemaError"));
        return;
      }
      const rawTokens =
        record.tokens && typeof record.tokens === "object" && !Array.isArray(record.tokens)
          ? ({ ...(record.tokens as Record<string, unknown>) } as Record<string, unknown>)
          : {};
      let strippedLogs = false;
      if ("logs" in rawTokens) {
        delete rawTokens.logs;
        strippedLogs = true;
      }
      const normalized: ChatThemeManifest = {
        ...(record as unknown as ChatThemeManifest),
        id,
        schema: CHAT_THEME_SCHEMA,
        tokens: rawTokens as ChatThemeManifest["tokens"],
      };
      onApplyManifest(normalized);
      if (strippedLogs) {
        showToast({
          kind: "info",
          title: t("chat.theme.customizer.jsonAction"),
          message: t("chat.theme.customizer.jsonLogsStripped"),
        });
      }
      showToast({
        kind: "success",
        title: t("chat.theme.customizer.jsonAction"),
        message: t("chat.theme.customizer.jsonApplied"),
      });
      onClose();
    } catch (err) {
      setError(
        t("chat.theme.customizer.jsonInvalid", {
          reason: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  };

  return (
    <Dialog
      className="chat-theme-customizer__json-dialog"
      closeLabel={t("common.close")}
      footer={
        <>
          <Button
            icon={
              copied ? <Check aria-hidden className="button__icon" /> : <Copy aria-hidden className="button__icon" />
            }
            onClick={() => void handleCopy()}
          >
            {t("chat.theme.customizer.jsonCopy")}
          </Button>
          <Button icon={<Download aria-hidden className="button__icon" />} onClick={handleDownload}>
            {t("chat.theme.customizer.jsonDownload")}
          </Button>
          <Button onClick={onClose} variant="ghost">
            {t("common.cancel")}
          </Button>
          <Button onClick={handleApply} variant="primary">
            {t("chat.theme.customizer.jsonApply")}
          </Button>
        </>
      }
      onClose={onClose}
      open={open}
      title={t("chat.theme.customizer.jsonTitle")}
    >
      <div className="chat-theme-customizer__json-body">
        <p className="chat-theme-customizer__muted-copy">{t("chat.theme.customizer.jsonHint")}</p>
        <TextArea
          aria-label={t("chat.theme.customizer.jsonTitle")}
          className="chat-theme-customizer__json-textarea"
          onChange={(event) => {
            setText(event.target.value);
            if (error) {
              setError("");
            }
          }}
          rows={18}
          value={text}
        />
        {error ? <p className="field-error">{error}</p> : null}
      </div>
    </Dialog>
  );
}
