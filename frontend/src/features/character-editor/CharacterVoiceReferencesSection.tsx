import { useEffect, useRef } from "react";
import { FolderSearch, Save, Sparkles, Trash2, Upload } from "lucide-react";

import type { VoiceReference } from "../../entities/config/types";
import { fileUrl } from "../../entities/files/repository";
import { baseName } from "../../shared/assets/assetText";
import { useI18n } from "../../shared/i18n";
import {
  AlertDialog,
  AsyncButton,
  AudioPlayer,
  Button,
  Dialog,
  EmptyState,
  FilePicker,
  IconButton,
  NumberInput,
  PathPickerDialog,
  Select,
  TaskProgress,
  TextInput,
} from "../../shared/ui";
import type { CharacterPageContext } from "./characterContext";
import {
  VOICE_LANG_CODES,
  VOICE_REF_EXTENSIONS,
  useCharacterVoiceReferencesController,
} from "./controllers/useCharacterVoiceReferencesController";
import "./CharacterVoiceReferencesSection.css";

interface CharacterVoiceReferencesSectionProps {
  ctx: CharacterPageContext;
  id?: string;
}

function SelectAllToggle({
  checked,
  disabled,
  indeterminate,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  indeterminate: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = indeterminate;
    }
  }, [indeterminate]);

  return (
    <label className="voice-refs__select-all">
      <input
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.checked)}
        ref={inputRef}
        type="checkbox"
      />
      <span>{label}</span>
    </label>
  );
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

export function CharacterVoiceReferencesSection({ ctx, id }: CharacterVoiceReferencesSectionProps) {
  const { t } = useI18n();
  const ctrl = useCharacterVoiceReferencesController(ctx);
  const readOnly = ctx.voiceReferenceReadOnly;
  const actionsDisabled = readOnly || ctrl.mutating;
  const selectedCount = ctrl.selectedIds.size;
  const taskActive =
    ctrl.activeTask !== null && (ctrl.activeTask.status === "queued" || ctrl.activeTask.status === "running");

  const deleteConfirmBody = (() => {
    const ids = ctrl.pendingDeleteIds ?? [];
    if (ids.length === 1) {
      const target = ctrl.voiceReferences.find((item) => item.id === ids[0]);
      return t("character.voiceRefs.deleteConfirmSingle", {
        filename: target ? baseName(target.path) || target.id : ids[0],
      });
    }
    return t("character.voiceRefs.deleteConfirmBatch", { count: ids.length });
  })();

  return (
    <section className="section page-section-anchor character-voice-refs" id={id}>
      <div className="section__header">
        <div className="character-voice-refs__title-group">
          <h2 className="section__title">{t("character.voiceRefs.section")}</h2>
          <span className="character-voice-refs__count">
            {t("character.voiceRefs.count", { count: ctrl.voiceReferences.length })}
          </span>
        </div>
        <div className="page__actions">
          <Button
            disabled={actionsDisabled || selectedCount === 0 || !ctx.isSavedCharacter}
            icon={<Trash2 aria-hidden className="button__icon" />}
            loading={ctrl.deletePending}
            onClick={ctrl.requestDeleteBatch}
            variant="danger"
          >
            {t("character.voiceRefs.deleteSelected", { count: selectedCount })}
          </Button>
          <AsyncButton
            disabled={actionsDisabled || !ctx.isSavedCharacter || ctrl.voiceReferences.length === 0}
            icon={<Sparkles aria-hidden className="button__icon" />}
            loading={ctrl.annotatePending}
            onClick={ctrl.handleSmartAnnotate}
            variant="default"
          >
            {selectedCount > 0
              ? t("character.voiceRefs.smartAnnotateSelected", { count: selectedCount })
              : t("character.voiceRefs.smartAnnotate")}
          </AsyncButton>
          <AsyncButton
            disabled={actionsDisabled}
            icon={<FolderSearch aria-hidden className="button__icon" />}
            loading={ctrl.smartPickPending}
            onClick={() => ctrl.setSmartPickDialogOpen(true)}
            variant="default"
          >
            {t("character.voiceRefs.smartPick")}
          </AsyncButton>
          <AsyncButton
            disabled={actionsDisabled}
            icon={<Upload aria-hidden className="button__icon" />}
            loading={ctrl.uploadPending}
            onClick={() => ctrl.setUploadPickerOpen(true)}
            variant="primary"
          >
            {t("character.voiceRefs.upload")}
          </AsyncButton>
        </div>
      </div>

      <p className="character-voice-refs__hint">
        {t("character.voiceRefs.usageHint", {
          exampleTag: "{happy}",
          resetSyntax: "{}",
          tagSyntax: "{trigger_tag}",
        })}
      </p>

      {readOnly ? (
        <p className="character-voice-section__locked-note">{t("character.voiceRefs.kaggleLockedNote")}</p>
      ) : null}

      {!ctx.isSavedCharacter ? (
        <p className="character-voice-refs__unsaved-note">{t("character.voiceRefs.saveCharacterFirst")}</p>
      ) : null}

      {ctrl.activeTask ? (
        <div className="character-voice-refs__task">
          <div className="character-voice-refs__task-header">
            <strong>
              {ctrl.activeTaskKind === "smart-pick"
                ? t("character.voiceRefs.taskPickTitle")
                : t("character.voiceRefs.taskAnnotateTitle")}
            </strong>
            {taskActive ? (
              <Button onClick={ctrl.cancelActiveTask} variant="ghost">
                {t("character.voiceRefs.taskCancel")}
              </Button>
            ) : (
              <Button onClick={ctrl.dismissActiveTask} variant="ghost">
                {t("character.voiceRefs.taskDismiss")}
              </Button>
            )}
          </div>
          <TaskProgress compact task={ctrl.activeTask} />
        </div>
      ) : null}

      {ctrl.voiceReferences.length > 0 ? (
        <>
          <div className="character-voice-refs__bulk-bar">
            <div className="character-voice-refs__bulk-group">
              <SelectAllToggle
                checked={ctrl.allSelected}
                disabled={actionsDisabled}
                indeterminate={ctrl.someSelected}
                label={t("character.voiceRefs.selectAll")}
                onChange={ctrl.toggleSelectAll}
              />
              {selectedCount > 0 ? (
                <>
                  <span className="character-voice-refs__selected-count">
                    {t("character.voiceRefs.selectedCount", { count: selectedCount })}
                  </span>
                  <Button disabled={actionsDisabled} onClick={ctrl.clearSelection} variant="ghost">
                    {t("character.voiceRefs.clearSelection")}
                  </Button>
                </>
              ) : null}
            </div>
            <AsyncButton
              data-voice-refs-save
              disabled={actionsDisabled || !ctx.isSavedCharacter || ctrl.dirtyCount === 0 || ctrl.hasTagErrors}
              icon={<Save aria-hidden className="button__icon" />}
              loading={ctrl.updatePending}
              onClick={ctrl.saveAllDirty}
              variant={ctrl.dirtyCount > 0 ? "primary" : "default"}
            >
              {ctrl.dirtyCount > 0
                ? t("character.voiceRefs.saveAnnotationsCount", { count: ctrl.dirtyCount })
                : t("character.voiceRefs.saveAnnotations")}
            </AsyncButton>
          </div>

          <div className="character-voice-refs__list">
            {ctrl.voiceReferences.map((ref) => {
              const rowDraft = ctrl.rowDraftFor(ref);
              const selected = ctrl.selectedIds.has(ref.id);
              const tagError = ctrl.tagErrors[ref.id];
              const filename = baseName(ref.path) || ref.id;
              const duration = formatDurationLabel(ref, t);
              const customLang =
                rowDraft.lang && !(VOICE_LANG_CODES as readonly string[]).includes(rowDraft.lang)
                  ? rowDraft.lang
                  : null;

              return (
                <article
                  className={`character-voice-refs__item${selected ? " character-voice-refs__item--selected" : ""}`}
                  key={ref.id}
                  onBlur={(event) => ctrl.handleRowBlur(ref.id, event)}
                >
                  <div className="character-voice-refs__item-head">
                    <label className="character-voice-refs__checkbox">
                      <input
                        aria-label={`${t("character.voiceRefs.selectItem")}: ${filename}`}
                        checked={selected}
                        disabled={actionsDisabled}
                        onChange={(event) => ctrl.toggleSelect(ref.id, event.currentTarget.checked)}
                        type="checkbox"
                      />
                    </label>
                    <div className="character-voice-refs__item-meta">
                      <span className="character-voice-refs__filename" title={ref.path}>
                        {filename}
                      </span>
                      {duration.label ? (
                        <span
                          className={`character-voice-refs__badge${
                            duration.outOfRange ? " character-voice-refs__badge--warn" : ""
                          }`}
                        >
                          {duration.label}
                        </span>
                      ) : null}
                      {ref.detected_emotion ? (
                        <span className="character-voice-refs__badge character-voice-refs__badge--onnx">
                          {t("character.voiceRefs.onnxDetected", { emotion: ref.detected_emotion })}
                        </span>
                      ) : null}
                    </div>
                    {ref.path ? (
                      <div className="character-voice-refs__player">
                        <AudioPlayer compact preload="none" src={fileUrl(ref.path)} />
                      </div>
                    ) : null}
                    <IconButton
                      className="character-voice-refs__delete-row"
                      disabled={actionsDisabled || !ctx.isSavedCharacter}
                      label={`${t("character.voiceRefs.deleteRow")}: ${filename}`}
                      onClick={() => ctrl.requestDeleteSingle(ref.id)}
                    >
                      <Trash2 aria-hidden className="icon-button__icon" />
                    </IconButton>
                  </div>

                  <div className="character-voice-refs__fields">
                    <label className="character-voice-refs__field">
                      <span className="character-voice-refs__field-label">{t("character.voiceRefs.emotion")}</span>
                      <TextInput
                        disabled={actionsDisabled}
                        onChange={(event) => ctrl.handleUpdateField(ref, "emotion", event.target.value)}
                        placeholder={t("character.voiceRefs.emotionPlaceholder")}
                        value={rowDraft.emotion}
                      />
                    </label>

                    <label className="character-voice-refs__field">
                      <span className="character-voice-refs__field-label">{t("character.voiceRefs.triggerTag")}</span>
                      <div className="character-voice-refs__tag-input">
                        <span aria-hidden className="character-voice-refs__tag-brace">
                          {"{"}
                        </span>
                        <TextInput
                          aria-invalid={Boolean(tagError)}
                          disabled={actionsDisabled}
                          onChange={(event) => ctrl.handleUpdateField(ref, "trigger_tag", event.target.value)}
                          placeholder={t("character.voiceRefs.triggerTagPlaceholder")}
                          value={rowDraft.trigger_tag}
                        />
                        <span aria-hidden className="character-voice-refs__tag-brace">
                          {"}"}
                        </span>
                      </div>
                      {tagError ? <span className="character-voice-refs__field-error">{tagError}</span> : null}
                    </label>

                    <label className="character-voice-refs__field">
                      <span className="character-voice-refs__field-label">{t("character.voiceRefs.lang")}</span>
                      <Select
                        disabled={actionsDisabled}
                        onChange={(event) => ctrl.handleUpdateField(ref, "lang", event.target.value)}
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

                    <label className="character-voice-refs__field character-voice-refs__field--full">
                      <span className="character-voice-refs__field-label">{t("character.voiceRefs.text")}</span>
                      <TextInput
                        disabled={actionsDisabled}
                        onChange={(event) => ctrl.handleUpdateField(ref, "text", event.target.value)}
                        placeholder={t("character.voiceRefs.textPlaceholder")}
                        value={rowDraft.text}
                      />
                    </label>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      ) : (
        <EmptyState
          action={
            <div className="character-voice-refs__empty-actions">
              <Button
                disabled={actionsDisabled}
                icon={<FolderSearch aria-hidden className="button__icon" />}
                onClick={() => ctrl.setSmartPickDialogOpen(true)}
                variant="default"
              >
                {t("character.voiceRefs.smartPick")}
              </Button>
              <Button
                disabled={actionsDisabled}
                icon={<Upload aria-hidden className="button__icon" />}
                onClick={() => ctrl.setUploadPickerOpen(true)}
                variant="primary"
              >
                {t("character.voiceRefs.upload")}
              </Button>
            </div>
          }
          body={t("character.voiceRefs.emptyBody", { tagSyntax: "{tag}" })}
          title={t("character.voiceRefs.emptyTitle")}
        />
      )}

      <PathPickerDialog
        acceptedExtensions={VOICE_REF_EXTENSIONS}
        mode="file"
        multiple
        onClose={() => ctrl.setUploadPickerOpen(false)}
        onSelect={(path) => ctrl.handleUploadPaths([path])}
        onSelectMany={ctrl.handleUploadPaths}
        open={ctrl.uploadPickerOpen}
        title={t("character.voiceRefs.uploadTitle")}
      />

      <Dialog
        className="voice-refs-pick-dialog"
        closeLabel={t("common.close")}
        footer={
          <>
            <Button disabled={ctrl.smartPickPending} onClick={() => ctrl.setSmartPickDialogOpen(false)}>
              {t("common.cancel")}
            </Button>
            <AsyncButton
              disabled={actionsDisabled || !ctrl.smartPickFolderPath.trim()}
              loading={ctrl.smartPickPending}
              onClick={ctrl.handleConfirmSmartPick}
              variant="primary"
            >
              {t("character.voiceRefs.smartPickConfirm")}
            </AsyncButton>
          </>
        }
        onClose={() => ctrl.setSmartPickDialogOpen(false)}
        open={ctrl.smartPickDialogOpen}
        title={t("character.voiceRefs.smartPickDialogTitle")}
      >
        <div className="voice-refs-pick-dialog__body">
          <p className="voice-refs-pick-dialog__hint">{t("character.voiceRefs.smartPickDialogHint")}</p>
          <label className="field-row">
            <span className="field-row__label">{t("character.voiceRefs.smartPickFolder")}</span>
            <span className="field-row__control">
              <FilePicker
                disabled={actionsDisabled}
                onChange={(event) => ctrl.setSmartPickFolderPath(event.target.value)}
                onPathChange={(path) => ctrl.setSmartPickFolderPath(path)}
                pickLabel={t("character.voiceRefs.smartPickFolderPlaceholder")}
                pickerMode="directory"
                pickerTitle={t("character.voiceRefs.smartPickFolder")}
                placeholder={t("character.voiceRefs.smartPickFolderPlaceholder")}
                value={ctrl.smartPickFolderPath}
              />
            </span>
          </label>
          <label className="field-row">
            <span className="field-row__label">{t("character.voiceRefs.smartPickMaxCount")}</span>
            <span className="field-row__control">
              <NumberInput
                disabled={actionsDisabled}
                max={20}
                min={1}
                onChange={(event) => ctrl.setSmartPickMaxCount(Number(event.target.value))}
                step={1}
                value={ctrl.smartPickMaxCount}
              />
            </span>
          </label>
        </div>
      </Dialog>

      <AlertDialog
        body={deleteConfirmBody}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        confirmLabel={t("common.delete")}
        onCancel={ctrl.cancelDelete}
        onConfirm={ctrl.confirmDelete}
        open={Boolean(ctrl.pendingDeleteIds?.length)}
        pending={ctrl.deletePending}
        title={t("character.voiceRefs.deleteConfirmTitle")}
      />
    </section>
  );
}
