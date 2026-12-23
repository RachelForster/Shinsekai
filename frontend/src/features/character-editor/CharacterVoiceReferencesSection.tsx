import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, CircleHelp, FolderSearch, Save, Sparkles, Trash2, Upload } from "lucide-react";

import { baseName } from "../../shared/assets/assetText";
import { useI18n } from "../../shared/i18n";
import {
  AlertDialog,
  AsyncButton,
  Button,
  Dialog,
  FilePicker,
  NumberInput,
  PathPickerDialog,
  placeTooltipBubble,
  resolveTaskMessage,
  TaskProgress,
} from "../../shared/ui";
import { getPlatform } from "../../shared/platform/platform";
import { isRemotePcActive } from "../../shared/platform/runtimeTarget";
import { VoiceDesignDialog } from "./VoiceDesignDialog";
import { CharacterVoiceReferenceRow } from "./CharacterVoiceReferenceRow";
import type { CharacterPageContext } from "./characterContext";
import {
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

export function CharacterVoiceReferencesSection({ ctx, id }: CharacterVoiceReferencesSectionProps) {
  const { t } = useI18n();
  const ctrl = useCharacterVoiceReferencesController(ctx);
  const [collapsed, setCollapsed] = useState(false);
  const [designKey, setDesignKey] = useState<string | null>(null);
  const design = isRemotePcActive() ? undefined : getPlatform().characters.voiceDesign;
  useEffect(() => setDesignKey(null), [ctx.selectedCharacterKey]);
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
      <div className="section__header character-voice-refs__header">
        <div className="character-voice-refs__title-group">
          <h2 className="section__title">{t("character.voiceRefs.section")}</h2>
          <span className="character-voice-refs__count">
            {t("character.voiceRefs.count", { count: ctrl.voiceReferences.length })}
          </span>
          <span className="field-row__tooltip" onFocus={placeTooltipBubble} onPointerEnter={placeTooltipBubble}>
            <span aria-describedby="voice-refs-usage-tooltip" className="field-row__tooltip-trigger" tabIndex={0}>
              <CircleHelp aria-hidden className="field-row__tooltip-icon" />
            </span>
            <span className="field-row__tooltip-bubble" id="voice-refs-usage-tooltip" role="tooltip">
              {t("character.voiceRefs.usageHint", {
                exampleTag: "{happy}",
                resetSyntax: "{}",
                tagSyntax: "{trigger_tag}",
              })}
            </span>
          </span>
          {ctrl.voiceReferences.length > 0 ? (
            <Button
              aria-expanded={!collapsed}
              className="character-voice-refs__collapse-btn"
              icon={
                collapsed ? (
                  <ChevronRight aria-hidden className="button__icon" />
                ) : (
                  <ChevronDown aria-hidden className="button__icon" />
                )
              }
              onClick={() => setCollapsed((prev) => !prev)}
              variant="ghost"
            >
              {t(collapsed ? "character.voiceRefs.expand" : "character.voiceRefs.collapse")}
            </Button>
          ) : null}
        </div>
        <div className="page__actions">
          {design && (
            <Button
              disabled={actionsDisabled || !ctx.isSavedCharacter}
              onClick={() => setDesignKey(ctx.selectedCharacterKey)}
            >
              {t("character.design.title")}
            </Button>
          )}
          {design && designKey !== null && designKey === ctx.selectedCharacterKey && (
            <VoiceDesignDialog
              key={ctx.currentCharacterName}
              api={design}
              ctx={ctx}
              onClose={() => setDesignKey(null)}
            />
          )}

          {ctrl.voiceReferences.length > 0 ? (
            <AsyncButton
              disabled={actionsDisabled || !ctx.isSavedCharacter}
              icon={<Sparkles aria-hidden className="button__icon" />}
              loading={ctrl.annotatePending}
              onClick={ctrl.handleSmartAnnotate}
              variant="default"
            >
              {selectedCount > 0
                ? t("character.voiceRefs.smartAnnotateSelected", { count: selectedCount })
                : t("character.voiceRefs.smartAnnotate")}
            </AsyncButton>
          ) : null}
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
              {resolveTaskMessage(
                ctrl.activeTask.titleKey,
                ctrl.activeTask.titleParams,
                ctrl.activeTaskKind === "smart-pick"
                  ? t("character.voiceRefs.taskPickTitle")
                  : t("character.voiceRefs.taskAnnotateTitle"),
                t,
              )}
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
        collapsed ? null : (
          <div className="character-voice-refs__table">
            <div className="character-voice-refs__toolbar">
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
                    <Button
                      disabled={actionsDisabled || !ctx.isSavedCharacter}
                      icon={<Trash2 aria-hidden className="button__icon" />}
                      loading={ctrl.deletePending}
                      onClick={ctrl.requestDeleteBatch}
                      variant="danger"
                    >
                      {t("character.voiceRefs.deleteSelected", { count: selectedCount })}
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

            <div aria-hidden="true" className="character-voice-refs__columns">
              <span />
              <span>{t("character.voiceRefs.colAudio")}</span>
              <span>{t("character.voiceRefs.emotion")}</span>
              <span>{t("character.voiceRefs.triggerTag")}</span>
              <span>{t("character.voiceRefs.lang")}</span>
              <span>{t("character.voiceRefs.text")}</span>
              <span />
            </div>

            <div className="character-voice-refs__list">
              {ctrl.voiceReferences.map((refItem) => (
                <CharacterVoiceReferenceRow
                  actionsDisabled={actionsDisabled}
                  canDelete={ctx.isSavedCharacter}
                  key={refItem.id}
                  onRequestDelete={ctrl.requestDeleteSingle}
                  onRowBlur={ctrl.handleRowBlur}
                  onToggleSelect={ctrl.toggleSelect}
                  onUpdateField={ctrl.handleUpdateField}
                  refItem={refItem}
                  rowDraft={ctrl.rowDraftFor(refItem)}
                  selected={ctrl.selectedIds.has(refItem.id)}
                  tagError={ctrl.tagErrors[refItem.id]}
                />
              ))}
            </div>
          </div>
        )
      ) : (
        <div className="character-voice-refs__empty">{t("character.voiceRefs.emptyTitle")}</div>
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
