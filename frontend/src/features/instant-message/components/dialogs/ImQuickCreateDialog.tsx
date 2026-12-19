import { useEffect, useMemo, useState } from "react";
import { Check, MessageCircle, Search, Users } from "lucide-react";

import { Portrait, resolveSpritePortraitCrop } from "../../../../shared/components/Portrait";
import { useI18n } from "../../../../shared/i18n";
import type {
  Character,
  ImChatType,
  ImCreateThreadInput,
  ImVoiceFrequency,
  TemplateSummary,
} from "../../../../shared/platform/types";
import { findSelfPersona, isSelfPersonaCharacter } from "../../../../shared/playerCharacterOptions";
import { Button, Dialog, SegmentedRadio, Select, Switch, TextArea, TextInput } from "../../../../shared/ui";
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

export interface ImQuickCreateDialogProps {
  characters: readonly Character[];
  creating?: boolean;
  initialTitle?: string;
  onClose: () => void;
  onCreateThread: (input: ImCreateThreadInput) => Promise<void> | void;
  onOpenTemplates: () => void;
  open: boolean;
  templates: readonly TemplateSummary[];
}

export function ImQuickCreateDialog({
  characters,
  creating = false,
  initialTitle = "",
  onClose,
  onCreateThread,
  onOpenTemplates,
  open,
  templates,
}: ImQuickCreateDialogProps) {
  const { t } = useI18n();
  const selectableCharacters = useMemo(() => characters.filter((item) => !isSelfPersonaCharacter(item)), [characters]);
  const selfPersona = useMemo(() => findSelfPersona(characters), [characters]);

  const [chatType, setChatType] = useState<ImChatType>("dm");
  const [selectedNames, setSelectedNames] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [title, setTitle] = useState(initialTitle);
  const [templateId, setTemplateId] = useState("");
  const [topic, setTopic] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [voiceFrequency, setVoiceFrequency] = useState<ImVoiceFrequency>("occasional");
  const [proactiveEnabled, setProactiveEnabled] = useState(true);
  const [proactiveAllowCalls, setProactiveAllowCalls] = useState(true);

  useEffect(() => {
    if (!open) return;
    setChatType("dm");
    setSearch("");
    setTitle(initialTitle);
    setTemplateId(templates[0]?.id ?? "");
    setTopic("");
    setSystemPrompt("");
    setVoiceFrequency("occasional");
    setProactiveEnabled(true);
    setProactiveAllowCalls(true);
    setSelectedNames(selectableCharacters[0]?.name ? [selectableCharacters[0].name] : []);
  }, [initialTitle, open, selectableCharacters, templates]);

  const filteredCharacters = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return selectableCharacters;
    return selectableCharacters.filter((char) => char.name.toLowerCase().includes(q));
  }, [search, selectableCharacters]);

  const handleModeChange = (nextMode: ImChatType) => {
    setChatType(nextMode);
    if (nextMode === "dm" && selectedNames.length > 1) {
      setSelectedNames([selectedNames[0]]);
    }
  };

  const toggleCharacter = (name: string) => {
    if (chatType === "dm") {
      setSelectedNames([name]);
      return;
    }
    setSelectedNames((current) =>
      current.includes(name) ? current.filter((item) => item !== name) : [...current, name],
    );
  };

  const minRequired = chatType === "group" ? 2 : 1;
  const isValidSelection = selectedNames.length >= minRequired;

  const handleSubmit = () => {
    if (!isValidSelection || creating) return;
    const matchedTemplate = templates.find((item) => item.id === templateId);
    const resolvedTitle = title.trim() || selectedNames.slice(0, 3).join(" · ");
    void onCreateThread({
      characters: selectedNames,
      chatType,
      playerCharacter: selfPersona?.name || "",
      proactiveAllowCalls: proactiveEnabled && proactiveAllowCalls,
      proactiveEnabled,
      proactiveIntervalSec: 180,
      systemPrompt: systemPrompt.trim(),
      templateId: templateId || "",
      templateName: matchedTemplate?.name || "",
      title: resolvedTitle,
      topic: topic.trim(),
      voiceFrequency,
    });
  };

  return (
    <Dialog
      className="im-quick-create-dialog"
      closeLabel={t("common.close")}
      footer={
        <div className="im-quick-create__footer">
          <Button onClick={onOpenTemplates} variant="ghost">
            {t("im.create.manageTemplates")}
          </Button>
          <div className="im-quick-create__footer-actions">
            <Button onClick={onClose}>{t("common.cancel")}</Button>
            <Button disabled={!isValidSelection} loading={creating} onClick={handleSubmit} variant="primary">
              {t("im.create.submit")}
            </Button>
          </div>
        </div>
      }
      onClose={onClose}
      open={open}
      title={t("im.create.title")}
    >
      <div className="im-quick-create__body">
        <div className="im-quick-create__field">
          <span className="im-quick-create__label">{t("im.create.modeLabel")}</span>
          <SegmentedRadio<ImChatType>
            ariaLabel={t("im.create.modeLabel")}
            name="im-create-mode"
            onChange={handleModeChange}
            options={[
              {
                icon: <MessageCircle aria-hidden className="segmented-radio__icon" />,
                label: t("im.create.dm"),
                value: "dm",
              },
              {
                icon: <Users aria-hidden className="segmented-radio__icon" />,
                label: t("im.create.group"),
                value: "group",
              },
            ]}
            value={chatType}
          />
        </div>

        <div className="im-quick-create__field">
          <div className="im-quick-create__label-row">
            <span className="im-quick-create__label">{t("im.create.charactersLabel")}</span>
            <span className="im-quick-create__hint">
              {t(chatType === "group" ? "im.create.charactersHintGroup" : "im.create.charactersHintDm")}
              {selectedNames.length > 0 ? ` · ${t("im.create.selectedCount", { count: selectedNames.length })}` : ""}
            </span>
          </div>

          {selectableCharacters.length > 4 ? (
            <label className="im-quick-create__search">
              <Search aria-hidden size={14} />
              <input
                aria-label={t("im.create.searchCharacter")}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t("im.create.searchCharacter")}
                type="search"
                value={search}
              />
            </label>
          ) : null}

          <div className="im-quick-create__char-grid" role="group" aria-label={t("im.create.charactersLabel")}>
            {filteredCharacters.length === 0 ? (
              <p className="im-quick-create__empty">{t("im.create.noCharacters")}</p>
            ) : (
              filteredCharacters.map((char) => {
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
                      size={36}
                    />
                    <span className="im-quick-create__char-name">{char.name}</span>
                    {selected ? (
                      <span aria-hidden className="im-quick-create__check">
                        <Check size={12} />
                      </span>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
          {!isValidSelection ? (
            <p className="im-quick-create__validation" role="status">
              {t(chatType === "group" ? "im.create.needGroupChars" : "im.create.needDmChar")}
            </p>
          ) : null}
        </div>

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
            name="im-create-voice-freq"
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
            checked={proactiveEnabled}
            id="im-create-proactive"
            onChange={(event) => setProactiveEnabled(event.currentTarget.checked)}
          >
            {t("im.create.proactiveLabel")}
          </Switch>
          {proactiveEnabled ? (
            <Switch
              checked={proactiveAllowCalls}
              id="im-create-proactive-calls"
              onChange={(event) => setProactiveAllowCalls(event.currentTarget.checked)}
            >
              {t("im.create.proactiveAllowCalls")}
            </Switch>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
