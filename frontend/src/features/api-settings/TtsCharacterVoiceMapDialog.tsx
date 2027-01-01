import { useEffect, useRef, useState } from "react";
import { List, Plus, Save, Trash2 } from "lucide-react";

import { useI18n } from "../../shared/i18n";
import { Button, Dialog, IconButton, Select, TextInput } from "../../shared/ui";
import {
  parseCharacterVoiceEntries,
  serializeCharacterVoiceEntries,
  validateCharacterVoiceRows,
  type CharacterVoiceOption,
  type CharacterVoiceRow,
  type CharacterVoiceValidationError,
} from "./ttsCharacterVoiceMap";
import "./TtsCharacterVoiceMapDialog.css";

const CUSTOM_CHARACTER_SENTINEL = "__tts_custom_character__";

interface TtsCharacterVoiceMapDialogProps {
  characterOptions: readonly CharacterVoiceOption[];
  voiceOptions?: readonly CharacterVoiceOption[];
  description?: string;
  fieldKey: string;
  onClose: () => void;
  onSave: (serialized: string) => void;
  open: boolean;
  title: string;
  value: unknown;
}

export function TtsCharacterVoiceMapDialog({
  characterOptions,
  voiceOptions,
  description,
  fieldKey,
  onClose,
  onSave,
  open,
  title,
  value,
}: TtsCharacterVoiceMapDialogProps) {
  const { t } = useI18n();
  const nextRowSeqRef = useRef(0);
  const wasOpenRef = useRef(false);

  const createRow = (
    character = "",
    voiceId = "",
    customCharacter = characterOptions.length === 0,
  ): CharacterVoiceRow => {
    nextRowSeqRef.current += 1;
    return {
      character,
      customCharacter,
      id: `tts-voice-row-${nextRowSeqRef.current}`,
      voiceId,
    };
  };

  const buildRowsFromValue = (rawValue: unknown): CharacterVoiceRow[] => {
    const entries = parseCharacterVoiceEntries(rawValue);
    if (entries.length > 0) {
      return entries.map(({ character, voiceId }) => {
        const unknownVoice = voiceOptions?.length && !voiceOptions.some((option) => option.value === voiceId);
        return createRow(character, unknownVoice ? "" : voiceId, false);
      });
    }
    return [createRow("", "", characterOptions.length === 0)];
  };

  const [rows, setRows] = useState<CharacterVoiceRow[]>(() => (open ? buildRowsFromValue(value) : []));
  const [validationError, setValidationError] = useState<CharacterVoiceValidationError>(null);
  const [invalidRowIds, setInvalidRowIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setRows(buildRowsFromValue(value));
      setValidationError(null);
      setInvalidRowIds(new Set());
    }
    wasOpenRef.current = open;
  }, [open, value]);

  const optionValueSet = new Set(characterOptions.map((option) => option.value));
  const voiceIdColumnLabel =
    fieldKey === "character_reference_ids"
      ? t("api.tts.voiceMap.referenceIdColumn")
      : t("api.tts.voiceMap.voiceIdColumn");

  const errorMessage =
    validationError === "duplicate"
      ? t("api.tts.voiceMap.duplicateCharacter")
      : validationError === "incomplete"
        ? t("api.tts.voiceMap.incompleteRow")
        : "";

  const clearValidationForRow = (rowId: string) => {
    setValidationError(null);
    setInvalidRowIds((previous) => {
      if (!previous.has(rowId)) {
        return previous;
      }
      const next = new Set(previous);
      next.delete(rowId);
      return next;
    });
  };

  const updateRow = (rowId: string, patch: Partial<CharacterVoiceRow>) => {
    setRows((previous) => previous.map((row) => (row.id === rowId ? { ...row, ...patch } : row)));
    clearValidationForRow(rowId);
  };

  const addRow = () => {
    setRows((previous) => [...previous, createRow("", "", characterOptions.length === 0)]);
    setValidationError(null);
  };

  const deleteRow = (rowId: string) => {
    setRows((previous) => previous.filter((row) => row.id !== rowId));
    clearValidationForRow(rowId);
  };

  const handleSave = () => {
    const result = validateCharacterVoiceRows(rows);
    if (result.error) {
      setValidationError(result.error);
      setInvalidRowIds(result.invalidRowIds);
      return;
    }
    onSave(serializeCharacterVoiceEntries(result.entries));
    onClose();
  };

  return (
    <Dialog
      bodyClassName="tts-voice-map-dialog__body"
      className="tts-voice-map-dialog"
      closeLabel={t("common.close")}
      footer={
        <>
          <Button
            className="tts-voice-map-dialog__add-row"
            icon={<Plus aria-hidden className="button__icon" />}
            onClick={addRow}
          >
            {t("api.tts.voiceMap.addRow")}
          </Button>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button icon={<Save aria-hidden className="button__icon" />} onClick={handleSave} variant="primary">
            {t("common.save")}
          </Button>
        </>
      }
      onClose={onClose}
      open={open}
      title={title}
    >
      {description && !voiceOptions?.length ? <p className="tts-voice-map-dialog__hint">{description}</p> : null}

      {errorMessage ? (
        <p className="tts-voice-map-dialog__error" role="alert">
          {errorMessage}
        </p>
      ) : null}

      {rows.length === 0 ? (
        <p className="tts-voice-map-dialog__empty">{t("api.tts.voiceMap.emptyTableHint")}</p>
      ) : (
        <div aria-label={title} className="tts-voice-map-table" role="group">
          <div aria-hidden="true" className="tts-voice-map-row tts-voice-map-row--header">
            <span />
            <span className="tts-voice-map-row__label">{t("api.tts.voiceMap.characterColumn")}</span>
            <span className="tts-voice-map-row__label">{voiceIdColumnLabel}</span>
            <span />
          </div>

          {rows.map((row, index) => {
            const rowInvalid = invalidRowIds.has(row.id);
            const isCharInvalid =
              rowInvalid &&
              (validationError === "duplicate" || (validationError === "incomplete" && !row.character.trim()));
            const isVoiceInvalid = rowInvalid && validationError === "incomplete" && !row.voiceId.trim();
            const usedByOtherRows = new Set(
              rows
                .filter((candidate) => candidate.id !== row.id && candidate.character.trim())
                .map((candidate) => candidate.character.trim().toLowerCase()),
            );
            const showDropdown = !row.customCharacter && characterOptions.length > 0;
            const hasLegacyUnlistedValue = Boolean(row.character && !optionValueSet.has(row.character));

            return (
              <div className="tts-voice-map-row" key={row.id}>
                <span className="tts-voice-map-row__index">{index + 1}</span>

                <div className="tts-voice-map-row__cell">
                  {showDropdown ? (
                    <Select
                      aria-label={`${t("api.tts.voiceMap.characterColumn")} ${index + 1}`}
                      className={isCharInvalid ? "select--error" : ""}
                      onChange={(event) => {
                        const next = event.target.value;
                        if (next === CUSTOM_CHARACTER_SENTINEL) {
                          updateRow(row.id, { character: "", customCharacter: true });
                        } else {
                          updateRow(row.id, { character: next, customCharacter: false });
                        }
                      }}
                      value={row.character}
                    >
                      <option value="">{t("api.tts.voiceMap.selectCharacterPlaceholder")}</option>
                      {hasLegacyUnlistedValue ? <option value={row.character}>{row.character}</option> : null}
                      {characterOptions.map((option) => (
                        <option
                          disabled={usedByOtherRows.has(option.value.toLowerCase())}
                          key={option.value}
                          value={option.value}
                        >
                          {option.label}
                        </option>
                      ))}
                      <option value={CUSTOM_CHARACTER_SENTINEL}>{t("api.tts.voiceMap.customCharacterOption")}</option>
                    </Select>
                  ) : (
                    <div className="tts-voice-map-row__custom-char">
                      <TextInput
                        aria-label={`${t("api.tts.voiceMap.characterColumn")} ${index + 1}`}
                        className={isCharInvalid ? "input--error" : ""}
                        maxLength={200}
                        onChange={(event) => updateRow(row.id, { character: event.target.value })}
                        placeholder={t("api.tts.voiceMap.customCharacterPlaceholder")}
                        value={row.character}
                      />
                      {characterOptions.length > 0 ? (
                        <IconButton
                          label={t("api.tts.voiceMap.switchToCharacterList")}
                          onClick={() => updateRow(row.id, { customCharacter: false })}
                        >
                          <List aria-hidden className="icon-button__icon" />
                        </IconButton>
                      ) : null}
                    </div>
                  )}
                </div>

                <div className="tts-voice-map-row__cell tts-voice-map-row__cell--voice">
                  {voiceOptions?.length ? (
                    <Select
                      aria-label={`${voiceIdColumnLabel} ${index + 1}`}
                      className={isVoiceInvalid ? "select--error" : ""}
                      onChange={(event) => updateRow(row.id, { voiceId: event.target.value })}
                      value={row.voiceId}
                    >
                      <option value="">—</option>
                      {voiceOptions.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <TextInput
                      aria-label={`${voiceIdColumnLabel} ${index + 1}`}
                      className={isVoiceInvalid ? "input--error" : ""}
                      onChange={(event) => updateRow(row.id, { voiceId: event.target.value })}
                      placeholder={t("api.tts.voiceMap.voiceIdPlaceholder")}
                      spellCheck={false}
                      value={row.voiceId}
                    />
                  )}
                </div>

                <IconButton
                  className="tts-voice-map-row__delete"
                  label={`${t("api.tts.voiceMap.deleteRow")} ${index + 1}`}
                  onClick={() => deleteRow(row.id)}
                >
                  <Trash2 aria-hidden className="icon-button__icon" />
                </IconButton>
              </div>
            );
          })}
        </div>
      )}
    </Dialog>
  );
}
