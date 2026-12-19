import { useEffect, useMemo, useState } from "react";
import { Check, MessageCircle, Search, Users } from "lucide-react";

import { Portrait, resolveSpritePortraitCrop } from "../../../../shared/components/Portrait";
import { useI18n } from "../../../../shared/i18n";
import type { Character, ImChatType, ImCreateThreadInput } from "../../../../shared/platform/types";
import { findSelfPersona, isSelfPersonaCharacter } from "../../../../shared/playerCharacterOptions";
import { Button, Dialog, SegmentedRadio, TextInput } from "../../../../shared/ui";
import "./ImQuickCreateDialog.css";

export interface ImQuickCreateDialogProps {
  characters: readonly Character[];
  creating?: boolean;
  initialTitle?: string;
  onClose: () => void;
  onCreateThread: (input: ImCreateThreadInput) => Promise<void> | void;
  open: boolean;
}

export function ImQuickCreateDialog({
  characters,
  creating = false,
  initialTitle = "",
  onClose,
  onCreateThread,
  open,
}: ImQuickCreateDialogProps) {
  const { t } = useI18n();
  const selectableCharacters = useMemo(() => characters.filter((item) => !isSelfPersonaCharacter(item)), [characters]);
  const selfPersona = useMemo(() => findSelfPersona(characters), [characters]);

  const [chatType, setChatType] = useState<ImChatType>("dm");
  const [selectedNames, setSelectedNames] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [title, setTitle] = useState(initialTitle);

  useEffect(() => {
    if (!open) return;
    setChatType("dm");
    setSearch("");
    setTitle(initialTitle);
    setSelectedNames(selectableCharacters[0]?.name ? [selectableCharacters[0].name] : []);
  }, [initialTitle, open, selectableCharacters]);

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

  const submitThread = (names: string[]) => {
    if (creating) return;
    const minReq = chatType === "group" ? 2 : 1;
    if (names.length < minReq) return;
    const resolvedTitle = title.trim() || names.slice(0, 3).join(" · ");
    void onCreateThread({
      characters: names,
      chatType,
      memoryEnabled: true,
      playerCharacter: selfPersona?.name || "",
      proactiveAllowCalls: true,
      proactiveEnabled: true,
      proactiveIntervalSec: 180,
      systemPrompt: "",
      templateId: "",
      templateName: "",
      title: resolvedTitle,
      topic: "",
      voiceFrequency: "occasional",
    });
  };

  const minRequired = chatType === "group" ? 2 : 1;
  const isValidSelection = selectedNames.length >= minRequired;
  const showTitleInput = chatType === "group" || Boolean(initialTitle.trim());

  return (
    <Dialog
      className="im-quick-create-dialog im-quick-create-dialog--compact"
      closeLabel={t("common.close")}
      footer={
        <div className="im-quick-create__footer im-quick-create__footer--end">
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            disabled={!isValidSelection}
            loading={creating}
            onClick={() => submitThread(selectedNames)}
            variant="primary"
          >
            {t("im.create.submit")}
          </Button>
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
                    onDoubleClick={() => {
                      if (chatType === "dm") {
                        submitThread([char.name]);
                      }
                    }}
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

        {showTitleInput ? (
          <label className="im-quick-create__field">
            <span className="im-quick-create__label">{t("im.create.titleLabel")}</span>
            <TextInput
              maxLength={120}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={t("im.create.titlePlaceholder")}
              value={title}
            />
          </label>
        ) : null}
      </div>
    </Dialog>
  );
}
