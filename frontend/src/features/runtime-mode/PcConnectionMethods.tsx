import { ChevronDown, Link2, Router, Wifi } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { useOptionalI18n } from "../../shared/i18n";
import { Button, TextInput } from "../../shared/ui";
import { LanAddressForm } from "./LanAddressForm";
import { RelayServerForm } from "./RelayServerForm";
import type { PcConnection } from "./usePcConnection";

export type PcConnectionMethod = "lan" | "paste" | "relay";

interface MethodRowProps {
  children: ReactNode;
  icon: ReactNode;
  label: string;
  onToggle: () => void;
  open: boolean;
  /** A word at the right end, such as which setting is in use. */
  state?: string | null;
}

function MethodRow({ children, icon, label, onToggle, open, state }: MethodRowProps) {
  const bodyId = useId();
  const bodyRef = useRef<HTMLDivElement | null>(null);

  // The rows sit at the end of a scrolling sheet, so what a tap opens would start out of sight.
  useEffect(() => {
    if (open) bodyRef.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  }, [open]);

  return (
    <div className="pc-connect__method">
      <button
        aria-controls={open ? bodyId : undefined}
        aria-expanded={open}
        className="pc-connect__row"
        onClick={onToggle}
        type="button"
      >
        <span aria-hidden className="pc-connect__row-icon">
          {icon}
        </span>
        <span className="pc-connect__row-label">{label}</span>
        {state ? <span className="pc-connect__row-state">{state}</span> : null}
        <ChevronDown aria-hidden className="pc-connect__row-chevron" />
      </button>
      {open ? (
        <div aria-label={label} className="pc-connect__method-body" id={bodyId} ref={bodyRef} role="region">
          {children}
        </div>
      ) : null}
    </div>
  );
}

function PasteLinkForm({ connection }: { connection: PcConnection }) {
  const { t } = useOptionalI18n();
  const [link, setLink] = useState("");
  // Said here as well as at the top of the sheet, which is out of sight from this field.
  const [failed, setFailed] = useState(false);
  const pair = async () => {
    setFailed(false);
    if (await connection.pairWithLink(link)) setLink("");
    else setFailed(true);
  };
  return (
    <>
      <TextInput
        aria-label={t("remoteP2p.mobile.pasteUriLabel")}
        onChange={(event) => {
          setLink(event.target.value);
          setFailed(false);
          connection.clearError();
        }}
        placeholder={t("remoteP2p.mobile.pasteUriPlaceholder")}
        value={link}
      />
      {failed && connection.error ? (
        <p className="pc-connect__result" data-tone="danger" role="alert">
          {connection.error}
        </p>
      ) : null}
      <div className="pc-connect__form-actions">
        <Button
          disabled={connection.busy !== null || !link.trim()}
          onClick={() => void pair()}
          type="button"
          variant="primary"
        >
          {t(connection.busy === "pair" ? "remoteP2p.mobile.pairing" : "remoteP2p.mobile.pairButton")}
        </Button>
      </div>
    </>
  );
}

interface PcConnectionMethodsProps {
  connection: PcConnection;
  onOpenChange: (method: PcConnectionMethod | null) => void;
  open: PcConnectionMethod | null;
}

/** The ways to connect other than scanning, each folded into one row until it is wanted. */
export function PcConnectionMethods({ connection, onOpenChange, open }: PcConnectionMethodsProps) {
  const { t } = useOptionalI18n();
  const toggle = (method: PcConnectionMethod) => () => onOpenChange(open === method ? null : method);

  return (
    <section className="pc-connect__group">
      <h3 className="pc-connect__group-title">{t("remoteP2p.mobile.methodsTitle")}</h3>
      <div className="pc-connect__card">
        <MethodRow
          icon={<Link2 />}
          label={t("remoteP2p.mobile.pasteUriLabel")}
          onToggle={toggle("paste")}
          open={open === "paste"}
        >
          <PasteLinkForm connection={connection} />
        </MethodRow>
        <MethodRow
          icon={<Wifi />}
          label={t("remoteP2p.mobile.lanAddress")}
          onToggle={toggle("lan")}
          open={open === "lan"}
          state={connection.lanActive ? t("remoteP2p.mobile.inUse") : null}
        >
          <LanAddressForm connection={connection} />
        </MethodRow>
        <MethodRow
          icon={<Router />}
          label={t("remoteP2p.mobile.relayServer")}
          onToggle={toggle("relay")}
          open={open === "relay"}
          state={t(
            connection.config.customRelayEnabled ? "remoteP2p.mobile.relayCustom" : "remoteP2p.mobile.relayDefault",
          )}
        >
          <RelayServerForm onSaved={connection.refresh} />
        </MethodRow>
      </div>
    </section>
  );
}
