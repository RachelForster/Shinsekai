import type { FocusEvent } from "react";
import { Trash2 } from "lucide-react";

import type { VoiceReference } from "../../entities/config/types";
import { fileUrl } from "../../entities/files/repository";
import { baseName } from "../../shared/assets/assetText";
import { useI18n } from "../../shared/i18n";
import { AudioPlayer, IconButton, Select, TextInput } from "../../shared/ui";
import { VOICE_LANG_CODES, type VoiceRefRowDraft } from "./controllers/useCharacterVoiceReferencesController";

interface CharacterVoiceReferenceRowProps {
  actionsDisabled: boolean;
  canDelete: boolean;
  onRequestDelete: (id: string) => void;
  onRowBlur: (refId: string, event: FocusEvent<HTMLElement>) => void;
  onToggleSelect: (id: string, checked: boolean) => void;
  onUpdateField: (ref: VoiceReference, field: keyof VoiceRefRowDraft, value: string) => void;
  refItem: VoiceReference;
  rowDraft: VoiceRefRowDraft;
  selected: boolean;
  tagError?: string;
}

function formatDurationLabel(
  ref: VoiceReference,
  t: ReturnType<typeof useI18n>["t"],
): {
  label: string;
  outOfRange: boolean;
} {
  const seconds = ref.duration_seconds;
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) {
    return { label: "", outOfRange: false };
  }
  const formatted = seconds.toFixed(1);
  const outOfRange = seconds < 3 || seconds > 10;
  return {
    label: t(outOfRange ? "character.voiceRefs.durationOutOfRange" : "character.voiceRefs.duration", {
      seconds: formatted,
    }),
    outOfRange,
  };
}

export function CharacterVoiceReferenceRow({
  actionsDisabled,
  canDelete,
  onRequestDelete,
  onRowBlur,
  onToggleSelect,
  onUpdateField,
  refItem,
  rowDraft,
  selected,
  tagError,
}: CharacterVoiceReferenceRowProps) {
  const { t } = useI18n();
  const filename = baseName(refItem.path) || refItem.id;
  const duration = formatDurationLabel(refItem, t);
  const customLang =
    rowDraft.lang && !(VOICE_LANG_CODES as readonly string[]).includes(rowDraft.lang) ? rowDraft.lang : null;

  return (
    <article
      className={`character-voice-refs__item${selected ? " character-voice-refs__item--selected" : ""}`}
      onBlur={(event) => onRowBlur(refItem.id, event)}
    >
      <div className="character-voice-refs__row-main">
        <label className="character-voice-refs__checkbox">
          <input
            aria-label={`${t("character.voiceRefs.selectItem")}: ${filename}`}
            checked={selected}
            disabled={actionsDisabled}
            onChange={(event) => onToggleSelect(refItem.id, event.currentTarget.checked)}
            type="checkbox"
          />
        </label>

        <div className="character-voice-refs__player">
          {refItem.path ? <AudioPlayer compact preload="none" src={fileUrl(refItem.path)} /> : null}
        </div>

        <TextInput
          aria-label={t("character.voiceRefs.emotion")}
          className="character-voice-refs__input character-voice-refs__cell--emotion"
          disabled={actionsDisabled}
          onChange={(event) => onUpdateField(refItem, "emotion", event.target.value)}
          placeholder={t("character.voiceRefs.emotionPlaceholder")}
          value={rowDraft.emotion}
        />

        <div
          className={`character-voice-refs__tag-input character-voice-refs__cell--tag${
            tagError ? " character-voice-refs__tag-input--error" : ""
          }`}
        >
          <span aria-hidden className="character-voice-refs__tag-brace">
            {"{"}
          </span>
          <TextInput
            aria-invalid={Boolean(tagError)}
            aria-label={t("character.voiceRefs.triggerTag")}
            className="character-voice-refs__tag-field"
            disabled={actionsDisabled}
            onChange={(event) => onUpdateField(refItem, "trigger_tag", event.target.value)}
            placeholder={t("character.voiceRefs.triggerTagPlaceholder")}
            value={rowDraft.trigger_tag}
          />
          <span aria-hidden className="character-voice-refs__tag-brace">
            {"}"}
          </span>
        </div>

        <label className="character-voice-refs__select-wrap character-voice-refs__cell--lang">
          <span className="character-voice-refs__sr-only">{t("character.voiceRefs.lang")}</span>
          <Select
            className="character-voice-refs__select"
            disabled={actionsDisabled}
            onChange={(event) => onUpdateField(refItem, "lang", event.target.value)}
            value={rowDraft.lang}
          >
            <option value="">{t("character.voiceRefs.langAuto")}</option>
            {VOICE_LANG_CODES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
            {customLang ? <option value={customLang}>{customLang}</option> : null}
          </Select>
        </label>

        <TextInput
          aria-label={t("character.voiceRefs.text")}
          className="character-voice-refs__input character-voice-refs__cell--text"
          disabled={actionsDisabled}
          onChange={(event) => onUpdateField(refItem, "text", event.target.value)}
          placeholder={t("character.voiceRefs.textPlaceholder")}
          value={rowDraft.text}
        />

        <IconButton
          className="character-voice-refs__delete-row"
          disabled={actionsDisabled || !canDelete}
          label={`${t("character.voiceRefs.deleteRow")}: ${filename}`}
          onClick={() => onRequestDelete(refItem.id)}
        >
          <Trash2 aria-hidden className="icon-button__icon" />
        </IconButton>
      </div>

      <div className="character-voice-refs__row-meta">
        <span className="character-voice-refs__filename" title={refItem.path}>
          {filename}
        </span>
        {duration.label ? (
          <span
            className={`character-voice-refs__badge${duration.outOfRange ? " character-voice-refs__badge--warn" : ""}`}
          >
            {duration.label}
          </span>
        ) : null}
        {refItem.detected_emotion ? (
          <span className="character-voice-refs__badge character-voice-refs__badge--onnx">
            {t("character.voiceRefs.onnxDetected", { emotion: refItem.detected_emotion })}
          </span>
        ) : null}
        {tagError ? <span className="character-voice-refs__field-error">{tagError}</span> : null}
      </div>
    </article>
  );
}
