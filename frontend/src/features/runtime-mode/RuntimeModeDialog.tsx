import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, KeyRound, Laptop, Sparkles, Upload } from "lucide-react";
import { useNavigate } from "react-router-dom";

import {
  charactersQueryKey,
  exportCharacter,
  importCharacters,
  listCharacters,
} from "../../entities/character/repository";
import { configQueryKey } from "../../entities/config/repository";
import { useOptionalI18n } from "../../shared/i18n";
import { canConnectRemotePc, getRuntimeTarget, isRemotePcActive } from "../../shared/platform/runtimeTarget";
import { Button, Dialog, useToast } from "../../shared/ui";
import { QuickKeysTab } from "./QuickKeysTab";
import { RemotePcConnectionTab } from "./RemotePcConnectionTab";
import "./RuntimeModeDialog.css";

export type RuntimeModeDialogTab = "keys" | "characters" | "remote";

interface RuntimeModeDialogProps {
  open: boolean;
  onClose: () => void;
  initialTab?: RuntimeModeDialogTab;
}

export function RuntimeModeDialog({ open, onClose, initialTab }: RuntimeModeDialogProps) {
  const { t } = useOptionalI18n();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const target = getRuntimeTarget();
  const allowRemotePc = canConnectRemotePc();
  const remoteActive = isRemotePcActive();

  const [activeTab, setActiveTab] = useState<RuntimeModeDialogTab>(
    initialTab === "remote" && !allowRemotePc ? "keys" : (initialTab ?? "keys"),
  );
  const charFileInputRef = useRef<HTMLInputElement>(null);
  const [importingChar, setImportingChar] = useState(false);

  const charactersQuery = useQuery({
    queryFn: listCharacters,
    queryKey: charactersQueryKey,
    enabled: open,
  });

  useEffect(() => {
    if (!open) return;
    if (initialTab === "remote" && allowRemotePc) {
      setActiveTab("remote");
    } else if (initialTab === "characters" || initialTab === "keys") {
      setActiveTab(initialTab);
    }
  }, [allowRemotePc, initialTab, open]);

  const handleImportCharFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length) return;
    setImportingChar(true);
    try {
      const imported = await importCharacters(files);
      await queryClient.invalidateQueries({ queryKey: charactersQueryKey });
      await queryClient.invalidateQueries({ queryKey: configQueryKey });
      showToast({
        kind: "success",
        title: t("ops.runtime.charImportedTitle"),
        message: t("ops.runtime.charImportedMsg", {
          names: imported.map((c) => c.name).join(t("ops.runtime.listSeparator")),
        }),
      });
    } catch (error) {
      showToast({
        kind: "error",
        title: t("ops.runtime.charImportFailed"),
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setImportingChar(false);
    }
  };

  const handleExportChar = async (name: string) => {
    try {
      await exportCharacter(name);
      showToast({
        kind: "success",
        title: t("ops.runtime.charExportedTitle"),
        message: t("ops.runtime.charExportedMsg", { name }),
      });
    } catch (error) {
      showToast({
        kind: "error",
        title: t("ops.runtime.charExportFailed"),
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };

  return (
    <Dialog
      bodyClassName="runtime-mode-dialog__body"
      className="runtime-mode-dialog"
      closeLabel={t("ops.runtime.close")}
      footer={
        <div className="runtime-mode-dialog__footer">
          <Button
            onClick={() => {
              onClose();
              navigate("/settings/api");
            }}
            type="button"
          >
            {t("ops.runtime.fullWorkbench")}
          </Button>
          <Button onClick={onClose} type="button" variant="primary">
            {t("ops.runtime.done")}
          </Button>
        </div>
      }
      onClose={onClose}
      open={open}
      title={t("ops.runtime.title")}
    >
      <div className="runtime-mode-dialog__tabs" role="tablist">
        <button
          aria-selected={activeTab === "keys"}
          className="runtime-mode-dialog__tab"
          data-active={activeTab === "keys" ? "true" : "false"}
          onClick={() => setActiveTab("keys")}
          role="tab"
          type="button"
        >
          <KeyRound aria-hidden size={15} />
          <span>{t("ops.runtime.tabKeys")}</span>
        </button>
        <button
          aria-selected={activeTab === "characters"}
          className="runtime-mode-dialog__tab"
          data-active={activeTab === "characters" ? "true" : "false"}
          onClick={() => setActiveTab("characters")}
          role="tab"
          type="button"
        >
          <Sparkles aria-hidden size={15} />
          <span>{t("ops.runtime.tabCharacters")}</span>
        </button>
        {allowRemotePc ? (
          <button
            aria-selected={activeTab === "remote"}
            className="runtime-mode-dialog__tab"
            data-active={activeTab === "remote" ? "true" : "false"}
            onClick={() => setActiveTab("remote")}
            role="tab"
            type="button"
          >
            <Laptop aria-hidden size={15} />
            <span>{remoteActive ? t("ops.runtime.tabRemoteActive") : t("ops.runtime.tabRemoteIdle")}</span>
          </button>
        ) : null}
      </div>

      {activeTab === "keys" ? <QuickKeysTab open={open} target={target} /> : null}

      {activeTab === "characters" ? (
        <div className="runtime-mode-dialog__section">
          <p className="runtime-mode-dialog__hint">{t("ops.runtime.charHint")}</p>

          <input
            accept=".char,.zip,application/zip,application/octet-stream"
            className="runtime-mode-dialog__file-input"
            multiple
            onChange={(e) => void handleImportCharFile(e)}
            ref={charFileInputRef}
            type="file"
          />

          <div className="runtime-mode-dialog__actions">
            <Button
              disabled={importingChar}
              icon={<Upload aria-hidden className="button__icon" />}
              onClick={() => charFileInputRef.current?.click()}
              type="button"
              variant="primary"
            >
              {importingChar ? t("ops.runtime.importingChar") : t("ops.runtime.importChar")}
            </Button>
            <Button
              onClick={() => {
                onClose();
                navigate("/settings/characters");
              }}
              type="button"
            >
              {t("ops.runtime.openCharacterStudio")}
            </Button>
          </div>

          <div className="runtime-mode-dialog__char-list">
            {(charactersQuery.data ?? []).map((char) => (
              <div className="runtime-mode-dialog__char-item" key={char.name}>
                <div>
                  <strong>{char.name}</strong>
                  <span className="runtime-mode-dialog__char-meta">
                    {t("ops.runtime.charSpriteCount", { count: char.sprites?.length ?? 0 })} ·{" "}
                    {char.avatar_type || "static"}
                  </span>
                </div>
                <Button
                  icon={<Download aria-hidden className="button__icon" />}
                  onClick={() => void handleExportChar(char.name)}
                  type="button"
                >
                  {t("ops.runtime.exportChar")}
                </Button>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {activeTab === "remote" && allowRemotePc ? <RemotePcConnectionTab /> : null}
    </Dialog>
  );
}
