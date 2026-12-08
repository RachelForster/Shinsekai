import { ShieldOff, Trash2 } from "lucide-react";

import { useI18n } from "../../shared/i18n";
import type { PairedDeviceDto } from "../../shared/platform/types";
import { Button } from "../../shared/ui";

function formatUnixTime(seconds: number): string {
  if (!seconds || !Number.isFinite(seconds)) return "-";
  return new Date(seconds * 1000).toLocaleString();
}

export interface P2pPairedDevicesSectionProps {
  devices: PairedDeviceDto[];
  busyDeviceId: string | null;
  formatEndpointId: (value: string | null | undefined) => string;
  onRevoke: (endpointId: string) => void;
  onDelete: (endpointId: string) => void;
}

export function P2pPairedDevicesSection({
  devices,
  busyDeviceId,
  formatEndpointId,
  onRevoke,
  onDelete,
}: P2pPairedDevicesSectionProps) {
  const { t } = useI18n();

  return (
    <div className="p2p-pairing-panel__devices">
      <h3 className="p2p-pairing-panel__devices-title">{t("remoteP2p.desktop.devicesTitle")}</h3>
      {devices.length === 0 ? (
        <p className="p2p-pairing-panel__help">{t("remoteP2p.desktop.devicesEmpty")}</p>
      ) : (
        devices.map((dev) => (
          <div className="p2p-pairing-panel__device-row" key={dev.endpointId}>
            <div className="p2p-pairing-panel__device-info">
              <div className="p2p-pairing-panel__device-head">
                <strong>{dev.deviceName}</strong>
                <span className="p2p-pairing-panel__badge" data-tone={dev.revoked ? "revoked" : "ok"}>
                  {dev.revoked ? t("remoteP2p.desktop.deviceRevokedBadge") : t("remoteP2p.desktop.deviceActiveBadge")}
                </span>
              </div>
              <span className="p2p-pairing-panel__meta-label">
                {formatEndpointId(dev.endpointId)} ·{" "}
                {t("remoteP2p.desktop.lastSeen", { time: formatUnixTime(dev.lastSeenAt) })}
              </span>
            </div>
            <div className="p2p-pairing-panel__device-actions">
              {!dev.revoked ? (
                <Button
                  disabled={busyDeviceId === dev.endpointId}
                  icon={<ShieldOff aria-hidden className="button__icon" />}
                  onClick={() => onRevoke(dev.endpointId)}
                  type="button"
                >
                  {t("remoteP2p.desktop.revokeDevice")}
                </Button>
              ) : null}
              <Button
                disabled={busyDeviceId === dev.endpointId}
                icon={<Trash2 aria-hidden className="button__icon" />}
                onClick={() => onDelete(dev.endpointId)}
                type="button"
              >
                {t("remoteP2p.desktop.deleteDevice")}
              </Button>
            </div>
          </div>
        ))
      )}
    </div>
  );
}
