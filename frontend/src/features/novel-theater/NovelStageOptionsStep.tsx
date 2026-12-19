import { useMemo } from "react";

import { useI18n } from "../../shared/i18n";
import type {
  Background,
  DialogFormatOption,
  DialogOutputFormatId,
  MediaSelectionMode,
} from "../../shared/platform/types";
import { Button, Select, TextInput } from "../../shared/ui";

const FALLBACK_NOVEL_DIALOG_FORMATS: DialogFormatOption[] = [
  { id: "json_v1", label: "JSON", builtin: true },
  { id: "xml_v1", label: "XML / HTML Tags", builtin: true },
  { id: "renpy_v1", label: "Ren'Py Script DSL", builtin: true },
];

export interface NovelStageOptionsStepProps {
  activeChapters: ReadonlyArray<{ index: number; title: string }>;
  activeDocId: string;
  backgroundName: string;
  backgrounds: ReadonlyArray<Background>;
  boundCharactersSummary: string;
  dialogFormats?: DialogFormatOption[];
  launching: boolean;
  mediaSelectionMode: MediaSelectionMode;
  onBack: () => void;
  onBackgroundNameChange: (value: string) => void;
  onLaunch: () => void;
  onMediaSelectionModeChange: (value: MediaSelectionMode) => void;
  onOutputFormatChange: (value: DialogOutputFormatId) => void;
  onStartChapterIndexChange: (value: number) => void;
  onTitleOverrideChange: (value: string) => void;
  outputFormat: DialogOutputFormatId;
  startChapterIndex: number;
  titleOverride: string;
}

export function NovelStageOptionsStep({
  activeChapters,
  activeDocId,
  backgroundName,
  backgrounds,
  boundCharactersSummary,
  dialogFormats,
  launching,
  mediaSelectionMode,
  onBack,
  onBackgroundNameChange,
  onLaunch,
  onMediaSelectionModeChange,
  onOutputFormatChange,
  onStartChapterIndexChange,
  onTitleOverrideChange,
  outputFormat,
  startChapterIndex,
  titleOverride,
}: NovelStageOptionsStepProps) {
  const { t } = useI18n();
  const formatOptions = useMemo(
    () => (dialogFormats?.length ? dialogFormats : FALLBACK_NOVEL_DIALOG_FORMATS),
    [dialogFormats],
  );

  return (
    <>
      <h3>{t("novel.wizard.stageTitle")}</h3>
      <div className="form-grid form-grid--two">
        <label className="field-row">
          <span className="field-row__label">{t("novel.wizard.titleLabel")}</span>
          <span className="field-row__control">
            <TextInput
              aria-label={t("novel.wizard.titleLabel")}
              disabled={launching}
              maxLength={120}
              onChange={(event) => onTitleOverrideChange(event.target.value)}
              placeholder={t("novel.wizard.titlePlaceholder")}
              value={titleOverride}
            />
          </span>
        </label>
        <label className="field-row">
          <span className="field-row__label">{t("novel.wizard.startChapterLabel")}</span>
          <span className="field-row__control">
            <Select
              aria-label={t("novel.wizard.startChapterLabel")}
              disabled={launching || activeChapters.length === 0}
              onChange={(event) => onStartChapterIndexChange(Number(event.target.value) || 0)}
              value={String(startChapterIndex)}
            >
              {activeChapters.map((chap) => (
                <option key={`start-chap-${chap.index}`} value={String(chap.index)}>
                  {chap.title}
                </option>
              ))}
            </Select>
          </span>
        </label>
        <label className="field-row">
          <span className="field-row__label">{t("novel.wizard.backgroundLabel")}</span>
          <span className="field-row__control">
            <Select
              aria-label={t("novel.wizard.backgroundLabel")}
              disabled={launching}
              onChange={(event) => onBackgroundNameChange(event.target.value)}
              value={backgroundName}
            >
              <option value="">{t("novel.wizard.backgroundNone")}</option>
              {backgrounds.map((bg) => (
                <option key={bg.name} value={bg.name}>
                  {bg.name}
                </option>
              ))}
            </Select>
          </span>
        </label>
        <label className="field-row">
          <span className="field-row__label">{t("novel.wizard.mediaModeLabel")}</span>
          <span className="field-row__control">
            <Select
              aria-label={t("novel.wizard.mediaModeLabel")}
              disabled={launching}
              onChange={(event) => onMediaSelectionModeChange(event.target.value as MediaSelectionMode)}
              value={mediaSelectionMode}
            >
              <option value="indexed">{t("novel.wizard.mediaModeIndexed")}</option>
              <option value="semantic">{t("novel.wizard.mediaModeSemantic")}</option>
            </Select>
          </span>
        </label>
        <label className="field-row">
          <span className="field-row__label">{t("template.field.outputFormat")}</span>
          <span className="field-row__control">
            <Select
              aria-label={t("template.field.outputFormat")}
              disabled={launching}
              onChange={(event) => onOutputFormatChange(event.target.value || "json_v1")}
              value={outputFormat}
            >
              {formatOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label || option.id}
                </option>
              ))}
            </Select>
          </span>
        </label>
      </div>

      <p className="novel-wizard__hint">
        {boundCharactersSummary
          ? t("novel.wizard.boundSummary", { names: boundCharactersSummary })
          : t("novel.wizard.pureDialogSummary")}
      </p>

      <div className="novel-wizard__actions">
        <Button disabled={launching} onClick={onBack} type="button">
          {t("novel.wizard.back")}
        </Button>
        <Button disabled={!activeDocId || launching} onClick={onLaunch} type="button" variant="primary">
          {launching ? t("novel.wizard.starting") : t("novel.wizard.start")}
        </Button>
      </div>
    </>
  );
}
