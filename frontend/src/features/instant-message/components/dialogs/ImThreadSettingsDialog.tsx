import { useEffect, useMemo, useState } from "react";
import { Check, Trash2 } from "lucide-react";

import { Portrait, resolveSpritePortraitCrop } from "../../../../shared/components/Portrait";
import { useI18n } from "../../../../shared/i18n";
import type {
  Character,
  ImThreadSummary,
  ImUpdateThreadInput,
  ImVoiceFrequency,
  TemplateSummary,
} from "../../../../shared/platform/types";
import { isSelfPersonaCharacter } from "../../../../shared/playerCharacterOptions";
import {
  AlertDialog,
  Button,
  Dialog,
  SegmentedRadio,
  Select,
  Switch,
  TextArea,
  TextInput,
} from "../../../../shared/ui";
import { ImProactiveIntervalControl } from "../ImProactiveIntervalControl";
import "./ImQuickCreateDialog.css";

const VOICE_FREQUENCY_OPTIONS: ReadonlyArray<{
  labelKey:
    | "im.settings.voiceFreq.off"
    | "im.settings.voiceFreq.rare"
    | "im.settings.voiceFreq.occasional"
    | "im.settings.voiceFreq.frequent";
  value: ImVoiceFrequency;
}> = [
  { labelKey: "im.settings.voiceFreq.off", value: "off" },
  { labelKey: "im.settings.voiceFreq.rare", value: "rare" },
  { labelKey: "im.settings.voiceFreq.occasional", value: "occasional" },
  { labelKey: "im.settings.voiceFreq.frequent", value: "frequent" },
];

export interface ImThreadSettingsDialogProps {
  characters: readonly Character[];
  onClose: () => void;
  onDelete: () => Promise<boolean>;
  onSave: (patch: ImUpdateThreadInput) => Promise<void>;
  open: boolean;
  saving?: boolean;
  templates: readonly TemplateSummary[];
  thread: ImThreadSummary | null;
}

export function ImThreadSettingsDialog({
  characters,
  onClose,
  onDelete,
  onSave,
  open,
  saving = false,
  templates,
  thread,
}: ImThreadSettingsDialogProps) {
  const { t } = useI18n();
  const selectableCharacters = useMemo(() => characters.filter((item) => !isSelfPersonaCharacter(item)), [characters]);

  const [title, setTitle] = useState("");
  const [selectedNames, setSelectedNames] = useState<string[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [topic, setTopic] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [voiceFrequency, setVoiceFrequency] = useState<ImVoiceFrequency>("occasional");
  const [memoryEnabled, setMemoryEnabled] = useState(true);
  const [proactiveEnabled, setProactiveEnabled] = useState(true);
  const [proactiveIntervalSec, setProactiveIntervalSec] = useState(180);
  const [proactiveAllowCalls, setProactiveAllowCalls] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open || !thread) return;
    setTitle(thread.title);
    setSelectedNames(thread.characters);
    setTemplateId(thread.templateId);
    setTopic(thread.topic);
    setSystemPrompt(thread.systemPrompt);
    setVoiceFrequency(thread.voiceFrequency);
    setMemoryEnabled(thread.memoryEnabled !== false);
    setProactiveEnabled(thread.proactiveEnabled);
    setProactiveIntervalSec(thread.proactiveIntervalSec ?? 180);
    setProactiveAllowCalls(thread.proactiveAllowCalls);
    setConfirmDelete(false);
  }, [open, thread]);

  if (!thread) {
    return null;
  }

  const toggleCharacter = (name: string) => {
    setSelectedNames((current) =>
      current.includes(name)
        ? current.length > 1
          ? current.filter((item) => item !== name)
          : current
        : [...current, name],
    );
  };

  const handleSave = () => {
    if (saving || selectedNames.length === 0) return;
    const matchedTemplate = templates.find((item) => item.id === templateId);
    void onSave({
      characters: selectedNames,
      chatType: selectedNames.length > 1 ? "group" : "dm",
      memoryEnabled,
      proactiveAllowCalls: proactiveEnabled && proactiveAllowCalls,
      proactiveEnabled,
      proactiveIntervalSec,
      systemPrompt: systemPrompt.trim(),
      templateId,
      templateName: matchedTemplate?.name || "",
      title: title.trim() || selectedNames.slice(0, 3).join(" · "),
      topic: topic.trim(),
      voiceFrequency,
    });
  };

  return (
    <>
      <Dialog
        className="im-quick-create-dialog"
        closeLabel={t("common.close")}
        footer={
          <div className="im-quick-create__footer">
            <Button
              disabled={saving}
              icon={<Trash2 aria-hidden className="button__icon" />}
              onClick={() => setConfirmDelete(true)}
              variant="danger"
            >
              {t("im.threadSettings.deleteThread")}
            </Button>
            <div className="im-quick-create__footer-actions">
              <Button onClick={onClose}>{t("common.cancel")}</Button>
              <Button disabled={selectedNames.length === 0} loading={saving} onClick={handleSave} variant="primary">
                {t("im.threadSettings.save")}
              </Button>
            </div>
          </div>
        }
        onClose={onClose}
        open={open}
        title={t("im.threadSettings.title")}
      >
        <div className="im-quick-create__body">
          <label className="im-quick-create__field">
            <span className="im-quick-create__label">{t("im.create.titleLabel")}</span>
            <TextInput
              maxLength={120}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={t("im.create.titlePlaceholder")}
              value={title}
            />
          </label>

          <label className="im-quick-create__field">
            <span className="im-quick-create__label">{t("im.create.templateLabel")}</span>
            <Select
              aria-label={t("im.create.templateLabel")}
              onChange={(e) => setTemplateId(e.target.value)}
              value={templateId}
            >
              <option value="">{t("im.create.templateDefault")}</option>
              {templates.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name}
                </option>
              ))}
            </Select>
          </label>

          <div className="im-quick-create__field">
            <span className="im-quick-create__label">{t("im.create.charactersLabel")}</span>
            <div className="im-quick-create__char-grid" role="group" aria-label={t("im.create.charactersLabel")}>
              {selectableCharacters.map((char) => {
                const selected = selectedNames.includes(char.name);
                return (
                  <button
                    aria-pressed={selected}
                    className="im-quick-create__char-card"
                    data-selected={selected ? "true" : "false"}
                    key={char.name}
                    onClick={() => toggleCharacter(char.name)}
                    type="button"
                  >
                    <Portrait
                      active={false}
                      alt=""
                      ariaHidden
                      crop={resolveSpritePortraitCrop(char, 0)}
                      name={char.name}
                      path={char.sprites[0]?.path}
                      shape="circle"
                      size={32}
                    />
                    <span className="im-quick-create__char-name">{char.name}</span>
                    {selected ? (
                      <span aria-hidden className="im-quick-create__check">
                        <Check size={12} />
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="im-quick-create__field">
            <span className="im-quick-create__label">{t("im.create.topicLabel")}</span>
            <TextInput
              maxLength={240}
              onChange={(event) => setTopic(event.target.value)}
              placeholder={t("im.create.topicPlaceholder")}
              value={topic}
            />
          </label>

          <label className="im-quick-create__field">
            <span className="im-quick-create__label">{t("im.create.systemPromptLabel")}</span>
            <TextArea
              maxLength={1000}
              onChange={(event) => setSystemPrompt(event.target.value)}
              placeholder={t("im.create.systemPromptPlaceholder")}
              rows={2}
              value={systemPrompt}
            />
          </label>

          <div className="im-quick-create__field">
            <span className="im-quick-create__label">{t("im.create.voiceFreqLabel")}</span>
            <SegmentedRadio<ImVoiceFrequency>
              ariaLabel={t("im.create.voiceFreqLabel")}
              name="im-edit-voice-freq"
              onChange={setVoiceFrequency}
              options={VOICE_FREQUENCY_OPTIONS.map((item) => ({
                label: t(item.labelKey),
                value: item.value,
              }))}
              size="sm"
              value={voiceFrequency}
            />
          </div>

          <div className="im-quick-create__switches">
            <Switch
              checked={memoryEnabled}
              id="im-edit-memory"
              onChange={(event) => setMemoryEnabled(event.currentTarget.checked)}
            >
              {t("im.header.sharedMemoryOn")}
            </Switch>
            <Switch
              checked={proactiveEnabled}
              id="im-edit-proactive"
              onChange={(event) => setProactiveEnabled(event.currentTarget.checked)}
            >
              {t("im.create.proactiveLabel")}
            </Switch>
            {proactiveEnabled ? (
              <>
                <div className="im-quick-create__field">
                  <span className="im-quick-create__label">{t("im.settings.proactiveInterval")}</span>
                  <ImProactiveIntervalControl
                    applyMode="controlled"
                    idPrefix="im-edit"
                    onChange={setProactiveIntervalSec}
                    valueSec={proactiveIntervalSec}
                  />
                </div>
                <Switch
                  checked={proactiveAllowCalls}
                  id="im-edit-proactive-calls"
                  onChange={(event) => setProactiveAllowCalls(event.currentTarget.checked)}
                >
                  {t("im.create.proactiveAllowCalls")}
                </Switch>
              </>
            ) : null}
          </div>
        </div>
      </Dialog>

      <AlertDialog
        body={t("im.threadSettings.deleteConfirmBody", { title: thread.title || thread.characters.join(" · ") })}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        confirmLabel={t("im.threadSettings.deleteThread")}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => {
          void onDelete().then((ok) => {
            if (ok) {
              setConfirmDelete(false);
              onClose();
            }
          });
        }}
        open={confirmDelete}
        pending={saving}
        title={t("im.threadSettings.deleteConfirmTitle")}
      />
    </>
  );
}
