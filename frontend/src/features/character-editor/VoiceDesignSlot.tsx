import { useI18n } from "../../shared/i18n";
import { AsyncButton, TextInput } from "../../shared/ui";

interface SlotProps {
  speakerId: string;
  busy: string;
  enabled: boolean;
  remaining?: number;
  confirmed: boolean;
  onChange: (id: string) => void;
  onCheck: () => void;
  onConfirm: (value: boolean) => void;
}

export function VoiceDesignSlot({
  speakerId,
  busy,
  enabled,
  remaining,
  confirmed,
  onChange,
  onCheck,
  onConfirm,
}: SlotProps) {
  const { t } = useI18n();
  return (
    <>
      <label>
        {t("character.design.slot")}
        <TextInput value={speakerId} disabled={!!busy} onChange={(e) => onChange(e.target.value)} />
      </label>
      <AsyncButton disabled={!!busy || !enabled || !speakerId.trim()} loading={busy === "check"} onClick={onCheck}>
        {t("character.design.check")}
      </AsyncButton>
      {remaining !== undefined && (
        <label>
          <input type="checkbox" disabled={!!busy} checked={confirmed} onChange={(e) => onConfirm(e.target.checked)} />
          {t("character.design.consume", { count: remaining, slot: speakerId.trim() })}
        </label>
      )}
    </>
  );
}
