import { useId, useMemo, useState } from "react";
import { Pencil } from "lucide-react";

import type { AdapterExtraFieldSchema } from "../../entities/config/types";
import { isMessageKey, useOptionalI18n } from "../../shared/i18n";
import { Button, FieldHelpTooltip } from "../../shared/ui";
import { TtsCharacterVoiceMapDialog } from "./TtsCharacterVoiceMapDialog";
import { parseCharacterVoiceEntries, type CharacterVoiceOption } from "./ttsCharacterVoiceMap";
import "./TtsCharacterVoiceMapDialog.css";

interface TtsCharacterVoiceMapFieldProps {
  characterOptions: readonly CharacterVoiceOption[];
  voiceOptions?: readonly CharacterVoiceOption[];
  disabled?: boolean;
  fieldKey: string;
  onChange: (value: string) => void;
  schema: AdapterExtraFieldSchema;
  value: unknown;
}

const MAX_SUMMARY_CHIPS = 3;

export function TtsCharacterVoiceMapField({
  characterOptions,
  voiceOptions,
  disabled = false,
  fieldKey,
  onChange,
  schema,
  value,
}: TtsCharacterVoiceMapFieldProps) {
  const { t } = useOptionalI18n();
  const [dialogOpen, setDialogOpen] = useState(false);
  const labelId = useId();
  const descriptionId = useId();

  const label = schema.labelKey && isMessageKey(schema.labelKey) ? t(schema.labelKey) : schema.label || fieldKey;
  const description =
    schema.descriptionKey && isMessageKey(schema.descriptionKey) ? t(schema.descriptionKey) : schema.description;

  const entries = useMemo(() => parseCharacterVoiceEntries(value), [value]);
  const characterLabelByValue = useMemo(
    () => new Map(characterOptions.map((option) => [option.value, option.label])),
    [characterOptions],
  );
  const visibleChips = entries.slice(0, MAX_SUMMARY_CHIPS);
  const remainingCount = entries.length - visibleChips.length;

  return (
    <div className="field-row field-row--full tts-voice-map-field">
      <span className="field-row__label">
        <span className="field-row__label-text" id={labelId}>
          {label}
        </span>
        <FieldHelpTooltip id={descriptionId} text={description} />
      </span>

      <span className="field-row__control">
        <div
          aria-describedby={description ? descriptionId : undefined}
          aria-labelledby={labelId}
          className="tts-voice-map-field__bar"
          role="group"
        >
          <div className="tts-voice-map-field__summary">
            {entries.length === 0 ? (
              <span className="tts-voice-map-field__empty">{t("api.tts.voiceMap.emptySummary")}</span>
            ) : (
              <>
                <span className="tts-voice-map-field__count">
                  {t("api.tts.voiceMap.configuredCount", { count: entries.length })}
                </span>
                <div className="tts-voice-map-field__chips">
                  {visibleChips.map((entry) => {
                    const displayName = characterLabelByValue.get(entry.character) ?? entry.character;
                    return (
                      <span
                        className="tts-voice-map-field__chip"
                        key={entry.character}
                        title={`${displayName}: ${entry.voiceId}`}
                      >
                        <span className="tts-voice-map-field__chip-name">{displayName}</span>
                        <span className="tts-voice-map-field__chip-id">{entry.voiceId}</span>
                      </span>
                    );
                  })}
                  {remainingCount > 0 ? (
                    <span className="tts-voice-map-field__chip tts-voice-map-field__chip--more">+{remainingCount}</span>
                  ) : null}
                </div>
              </>
            )}
          </div>

          <Button
            disabled={disabled}
            icon={<Pencil aria-hidden className="button__icon" />}
            onClick={() => setDialogOpen(true)}
          >
            {t("common.edit")}
          </Button>
        </div>
      </span>

      <TtsCharacterVoiceMapDialog
        characterOptions={characterOptions}
        voiceOptions={voiceOptions}
        description={description}
        fieldKey={fieldKey}
        onClose={() => setDialogOpen(false)}
        onSave={onChange}
        open={dialogOpen}
        title={label}
        value={value}
      />
    </div>
  );
}
