import { useEffect, useState } from "react";
import { Check, Copy, ExternalLink, Laptop, QrCode, Wifi } from "lucide-react";

import { isTauriDesktop } from "../../shared/desktop/desktopApi";
import { useI18n } from "../../shared/i18n";
import type { MobileAccessInfo } from "../../shared/platform/types";
import { Button, Dialog, useToast } from "../../shared/ui";
import { P2pPairingPanel } from "./P2pPairingPanel";
import "./MobileAccessDialog.css";

interface MobileAccessDialogProps {
  info: MobileAccessInfo | null;
  onClose: () => void;
  onOpenLocalChat: () => void | Promise<void>;
}

export function MobileAccessDialog({ info, onClose, onOpenLocalChat }: MobileAccessDialogProps) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const desktop = isTauriDesktop();

  const [tab, setTab] = useState<"p2p" | "lan">(desktop ? "p2p" : "lan");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (info) {
      setTab(desktop ? "p2p" : "lan");
      setCopied(false);
    }
  }, [desktop, info]);

  const handleCopy = async () => {
    if (!info?.url) return;
    await navigator.clipboard.writeText(info.url);
    setCopied(true);
    showToast({ kind: "success", title: t("mobileAccess.copied") });
  };

  return (
    <Dialog
      className="mobile-access-dialog"
      closeLabel={t("common.close")}
      footer={
        <>
          {info && (!desktop || tab === "lan") ? (
            <Button
              icon={
                copied ? <Check aria-hidden className="button__icon" /> : <Copy aria-hidden className="button__icon" />
              }
              onClick={() => void handleCopy()}
              type="button"
            >
              {copied ? t("mobileAccess.copied") : t("mobileAccess.copy")}
            </Button>
          ) : null}
          <Button
            icon={<ExternalLink aria-hidden className="button__icon" />}
            onClick={() => void onOpenLocalChat()}
            type="button"
            variant="primary"
          >
            {t("mobileAccess.openLocalChat")}
          </Button>
        </>
      }
      onClose={onClose}
      open={Boolean(info)}
      title={t("mobileAccess.title")}
    >
      {info ? (
        <div className="mobile-access-dialog__content">
          {desktop ? (
            <div className="mobile-access-dialog__tabs" role="tablist">
              <button
                aria-selected={tab === "p2p"}
                className="mobile-access-dialog__tab"
                data-active={tab === "p2p" ? "true" : "false"}
                onClick={() => setTab("p2p")}
                role="tab"
                type="button"
              >
                <Laptop aria-hidden size={15} />
                <span>{t("remoteP2p.tab.p2p")}</span>
              </button>
              <button
                aria-selected={tab === "lan"}
                className="mobile-access-dialog__tab"
                data-active={tab === "lan" ? "true" : "false"}
                onClick={() => setTab("lan")}
                role="tab"
                type="button"
              >
                <Wifi aria-hidden size={15} />
                <span>{t("remoteP2p.tab.lan")}</span>
              </button>
            </div>
          ) : null}

          {desktop && tab === "p2p" ? (
            <div className="mobile-access-dialog__p2p">
              <P2pPairingPanel />
            </div>
          ) : (
            <>
              <div className="mobile-access-dialog__lead">
                <QrCode aria-hidden size={20} />
                <p>{t("mobileAccess.description")}</p>
              </div>
              <img alt={t("mobileAccess.qrAlt")} className="mobile-access-dialog__qr" src={info.qrCodeDataUrl} />
              <div className="mobile-access-dialog__url">{info.url}</div>
              <p className="mobile-access-dialog__firewall">
                {t("mobileAccess.firewall", {
                  host: info.host,
                  httpPort: info.httpPort,
                  websocketPort: info.websocketPort,
                })}
              </p>
            </>
          )}
        </div>
      ) : null}
    </Dialog>
  );
}
