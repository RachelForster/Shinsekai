import { Image as ImageIcon, Trash2 } from "lucide-react";

import type { Sprite } from "../../entities/config/types";
import { fileUrl } from "../../entities/files/repository";
import { useI18n } from "../../shared/i18n";
import type { SpriteVoiceType } from "../../shared/platform/types";
import {
  AsyncButton,
  AudioPlayer,
  FilePicker,
  PathDisplay,
  SegmentedRadio,
  Select,
  TextInput,
  VisualMedia,
} from "../../shared/ui";

export interface SpriteInspectorProps {
  emotionTagsPending: boolean;
  /** Without it the sprite's outfit group is not offered. */
  onAssignGroup?: (group: string) => void;
  onPendingVoicePathChange: (path: string) => void;
  onSaveTags: () => void;
  onSpriteDelete: () => void;
  onSpriteTagChange: (value: string) => void;
  onSpriteVoiceDelete: () => void;
  onSpriteVoiceTextBlur: (text: string) => void;
  onSpriteVoiceTextChange: (value: string) => void;
  onSpriteVoiceTypeChange: (value: SpriteVoiceType) => void;
  onSpriteVoiceUpload: () => void;
  pendingVoicePath: string;
  sprite: Sprite;
  spriteDeletePending: boolean;
  spriteGroup: string;
  spriteGroups: string[];
  spriteGroupsPending: boolean;
  spriteTag: string;
  voiceDeletePending: boolean;
  voiceUploadPending: boolean;
}

/** Everything that can be set on one sprite: its outfit group, emotion tag and voice. */
export function SpriteInspector({
  emotionTagsPending,
  onAssignGroup,
  onPendingVoicePathChange,
  onSaveTags,
  onSpriteDelete,
  onSpriteTagChange,
  onSpriteVoiceDelete,
  onSpriteVoiceTextBlur,
  onSpriteVoiceTextChange,
  onSpriteVoiceTypeChange,
  onSpriteVoiceUpload,
  pendingVoicePath,
  sprite,
  spriteDeletePending,
  spriteGroup,
  spriteGroups,
  spriteGroupsPending,
  spriteTag,
  voiceDeletePending,
  voiceUploadPending,
}: SpriteInspectorProps) {
  const { t } = useI18n();
  const voiceType = sprite.voice_type ?? "fallback";
  const voiceTypeHintKey =
    voiceType === "reference"
      ? "character.sprite.voiceRefHint"
      : voiceType === "preset"
        ? "character.sprite.voicePresetHint"
        : "character.sprite.voiceFallbackHint";

  return (
    <aside className="asset-inspector">
      <div className="asset-inspector__preview asset-inspector__preview--character">
        {sprite.path ? (
          <VisualMedia alt="" errorMessage={t("visualMedia.videoError")} src={fileUrl(sprite.path)} />
        ) : (
          <ImageIcon aria-hidden className="asset-inspector__fallback" />
        )}
      </div>
      {onAssignGroup ? (
        <label className="field-row field-row--stack">
          <span className="field-row__label">{t("spriteGroup.assignLabel")}</span>
          <span className="field-row__control">
            <Select
              aria-label={t("spriteGroup.assignLabel")}
              disabled={spriteGroupsPending}
              onChange={(event) => onAssignGroup(event.target.value)}
              value={spriteGroup}
            >
              {spriteGroups.map((group) => (
                <option key={group} value={group}>
                  {group}
                </option>
              ))}
            </Select>
          </span>
        </label>
      ) : null}
      <label className="field-row field-row--stack">
        <span className="field-row__label">{t("character.sprite.tag")}</span>
        <span className="field-row__control">
          <div className="input-group sprite-tag-row">
            <TextInput
              className="sprite-tag-input"
              onChange={(event) => onSpriteTagChange(event.target.value)}
              value={spriteTag}
            />
            <AsyncButton loading={emotionTagsPending} onClick={onSaveTags} variant="default">
              {t("character.sprite.saveTags")}
            </AsyncButton>
          </div>
        </span>
      </label>
      <label className="field-row field-row--stack">
        <span className="field-row__label">{t("character.sprite.path")}</span>
        <span className="field-row__control">
          <PathDisplay className="path-display--input" path={sprite.path} />
        </span>
      </label>
      <label className="field-row field-row--stack">
        <span className="field-row__label">{t("character.sprite.voicePath")}</span>
        <span className="field-row__control">
          <PathDisplay className="path-display--input" path={sprite.voice_path ?? ""} />
          {sprite.voice_path ? (
            <AudioPlayer
              className="sprite-voice-player"
              label={t("character.sprite.voicePath")}
              preload="metadata"
              src={fileUrl(sprite.voice_path)}
            />
          ) : null}
        </span>
      </label>
      <div className="field-row field-row--stack">
        <span className="field-row__label">{t("character.sprite.voiceType")}</span>
        <span className="field-row__control">
          <SegmentedRadio
            ariaLabel={t("character.sprite.voiceType")}
            className="voice-type-selector"
            name="voiceType"
            onChange={onSpriteVoiceTypeChange}
            options={[
              { label: t("character.sprite.voiceTypeReference"), value: "reference" },
              { label: t("character.sprite.voiceTypePreset"), value: "preset" },
              { label: t("character.sprite.voiceTypeFallback"), value: "fallback" },
            ]}
            value={voiceType}
          />
          <p className="field-row__hint field-row__hint--voice-type">{t(voiceTypeHintKey)}</p>
        </span>
      </div>
      <label className="field-row field-row--stack">
        <span className="field-row__label">{t("character.sprite.voiceUploadPath")}</span>
        <span className="field-row__control">
          <FilePicker
            acceptedExtensions={voiceType === "reference" ? [".wav"] : [".flac", ".m4a", ".mp3", ".ogg", ".wav"]}
            onPathChange={onPendingVoicePathChange}
            pickLabel={t("common.chooseFile")}
            pickerTitle={t("character.sprite.voiceUploadPath")}
            value={pendingVoicePath}
          />
        </span>
      </label>
      {voiceType !== "fallback" ? (
        <label className="field-row field-row--stack">
          <span className="field-row__label">{t("character.sprite.voiceText")}</span>
          <span className="field-row__control">
            <div className="input-group sprite-tag-row">
              <TextInput
                className="sprite-tag-input"
                onBlur={(event) => onSpriteVoiceTextBlur(event.currentTarget.value)}
                onChange={(event) => onSpriteVoiceTextChange(event.target.value)}
                value={sprite.voice_text ?? ""}
              />
              <AsyncButton onClick={() => onSpriteVoiceTextBlur(sprite.voice_text ?? "")} variant="default">
                {t("character.sprite.saveVoiceText")}
              </AsyncButton>
            </div>
          </span>
        </label>
      ) : null}
      <div className="asset-inspector__actions">
        <AsyncButton
          icon={<Trash2 aria-hidden className="button__icon" />}
          loading={spriteDeletePending}
          onClick={onSpriteDelete}
          variant="danger"
        >
          {t("common.remove")}
        </AsyncButton>
        <AsyncButton loading={voiceDeletePending} onClick={onSpriteVoiceDelete} variant="ghost">
          {t("character.sprite.deleteVoice")}
        </AsyncButton>
        <AsyncButton loading={voiceUploadPending} onClick={onSpriteVoiceUpload} variant="default">
          {t("character.sprite.uploadVoice")}
        </AsyncButton>
      </div>
    </aside>
  );
}
