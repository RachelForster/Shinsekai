import { useState } from "react";
import { Check, RotateCcw, Save, UserPlus } from "lucide-react";

import { Portrait, resolveSpritePortraitCrop } from "../../shared/components/Portrait";
import { useI18n } from "../../shared/i18n";
import { getCharacterDisplayName } from "../../shared/playerCharacterOptions";
import type { Character } from "../../shared/platform/types";
import { PluginSlot } from "../../shared/plugin/PluginSlot";
import { AsyncButton, BottomSheet, Button, TextArea, TextInput } from "../../shared/ui";
import type { TemplateEditorContext } from "../template-editor/templateContext";
import "./MobileSetupSheets.css";

/** From this many characters on, the picker gets a search field. */
const SEARCH_FROM_COUNT = 9;

export function CharacterPortrait({ character, className }: { character: Character; className: string }) {
  return (
    <Portrait
      active={false}
      alt=""
      ariaHidden
      className={className}
      crop={resolveSpritePortraitCrop(character, 0)}
      loading="lazy"
      name={getCharacterDisplayName(character)}
      path={character.sprites[0]?.path}
      shape="fill"
    />
  );
}

interface MobileCastPickerSheetProps {
  characters: Character[];
  disabled?: boolean;
  /** Leads to the Characters tab, where a new character is made. */
  onCreate: () => void;
  onClose: () => void;
  onToggle: (name: string) => void;
  open: boolean;
  selected: readonly string[];
}

/** Every character as a row with a tick; a tap puts it in the chat or takes it out. */
export function MobileCastPickerSheet({
  characters,
  disabled,
  onClose,
  onCreate,
  onToggle,
  open,
  selected,
}: MobileCastPickerSheetProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? characters.filter(
        (character) =>
          character.name.toLowerCase().includes(needle) ||
          getCharacterDisplayName(character).toLowerCase().includes(needle),
      )
    : characters;

  return (
    <BottomSheet
      className="chat-setup-sheet"
      closeLabel={t("common.close")}
      onClose={onClose}
      open={open}
      title={t("conversation.mobile.addCharacter")}
    >
      {characters.length >= SEARCH_FROM_COUNT ? (
        <TextInput
          aria-label={t("template.characterDialog.searchPlaceholder")}
          className="chat-setup-sheet__search"
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("template.characterDialog.searchPlaceholder")}
          type="search"
          value={query}
        />
      ) : null}
      {characters.length === 0 ? (
        <p className="chat-setup-sheet__empty">{t("conversation.mobile.noCharacters")}</p>
      ) : visible.length === 0 ? (
        <p className="chat-setup-sheet__empty">{t("template.characterDialog.emptySearch")}</p>
      ) : (
        <div aria-label={t("template.field.characters")} className="chat-setup-sheet__list" role="group">
          {visible.map((character) => {
            const checked = selected.includes(character.name);
            return (
              <button
                aria-pressed={checked}
                className="chat-setup-sheet__option"
                disabled={disabled}
                key={character.name}
                onClick={() => onToggle(character.name)}
                type="button"
              >
                <CharacterPortrait character={character} className="chat-setup-sheet__avatar" />
                <span className="chat-setup-sheet__option-label">{getCharacterDisplayName(character)}</span>
                <span aria-hidden className="chat-setup-sheet__tick">
                  {checked ? <Check /> : null}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <button className="chat-setup-sheet__option chat-setup-sheet__option--accent" onClick={onCreate} type="button">
        <span aria-hidden className="chat-setup-sheet__option-icon">
          <UserPlus />
        </span>
        <span className="chat-setup-sheet__option-label">{t("conversation.mobile.newCharacter")}</span>
      </button>
      <Button className="chat-setup-sheet__done" onClick={onClose} variant="primary">
        {t("conversation.mobile.done")}
      </Button>
    </BottomSheet>
  );
}

interface TemplateSheetProps {
  ctx: TemplateEditorContext;
  onClose: () => void;
  open: boolean;
}

/** The saved templates to load from, and a way to keep the current choices as a template. */
export function MobileTemplateSheet({ ctx, onClose, open }: TemplateSheetProps) {
  const { t } = useI18n();
  const entityId = ctx.templateSelectValue || ctx.draft.id || undefined;

  return (
    <BottomSheet
      className="chat-setup-sheet"
      closeLabel={t("common.close")}
      onClose={onClose}
      open={open}
      title={t("launch.template")}
    >
      {ctx.templates.length === 0 ? (
        <p className="chat-setup-sheet__empty">{t("template.emptyBody")}</p>
      ) : (
        <div aria-label={t("launch.template")} className="chat-setup-sheet__list" role="radiogroup">
          {ctx.templates.map((template) => {
            const checked = template.id === ctx.templateSelectValue;
            return (
              <button
                aria-checked={checked}
                className="chat-setup-sheet__option"
                key={template.id}
                onClick={() => {
                  ctx.handleTemplateSelect(template.id);
                  onClose();
                }}
                role="radio"
                type="button"
              >
                <span className="chat-setup-sheet__option-label">{template.name}</span>
                <span aria-hidden className="chat-setup-sheet__tick">
                  {checked ? <Check /> : null}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <label className="chat-setup-sheet__field">
        <span className="chat-setup-sheet__field-label">{t("template.field.templateName")}</span>
        <TextInput
          className={ctx.nameError ? "input--error" : ""}
          onChange={(event) => {
            ctx.updateDraft({ name: event.target.value });
            if (event.target.value.trim()) {
              ctx.setNameError("");
            }
          }}
          value={ctx.draft.name}
        />
        {ctx.nameError ? (
          <span className="chat-setup-sheet__field-error" role="alert">
            {ctx.nameError}
          </span>
        ) : null}
      </label>
      <div className="chat-setup-sheet__actions">
        <PluginSlot
          context={{ entityId, entityType: "template", page: "template" }}
          maxInline={2}
          slot="template-header-actions"
        />
        {ctx.conversationId ? null : (
          <AsyncButton
            className="chat-setup-sheet__tonal"
            icon={<Save aria-hidden className="button__icon" />}
            loading={ctx.savePending}
            onClick={ctx.saveTemplate}
          >
            {t("conversation.mobile.saveTemplate")}
          </AsyncButton>
        )}
      </div>
    </BottomSheet>
  );
}

interface ScenarioSheetProps {
  ctx: TemplateEditorContext;
  onClose: () => void;
  open: boolean;
  placeholder: string;
  title: string;
}

/** The opening scene, typed in a sheet so that the keyboard has room. */
export function MobileScenarioSheet({ ctx, onClose, open, placeholder, title }: ScenarioSheetProps) {
  const { t } = useI18n();

  return (
    <BottomSheet
      className="chat-setup-sheet"
      closeLabel={t("common.close")}
      onClose={onClose}
      open={open}
      title={title}
    >
      <TextArea
        aria-label={title}
        className="chat-setup-sheet__textarea"
        onChange={(event) => {
          ctx.setSessionDraftActive(true);
          ctx.updateDraft({ baseScenario: event.target.value });
        }}
        placeholder={placeholder}
        rows={8}
        value={ctx.baseScenario}
      />
      {ctx.resolvedSelectedPresets.length > 0 ? (
        <p className="chat-setup-sheet__hint">
          {t("template.bar.presetsAppendHint", { count: ctx.resolvedSelectedPresets.length })}
        </p>
      ) : null}
      <div className="chat-setup-sheet__actions">
        <Button
          className="chat-setup-sheet__tonal"
          icon={<RotateCcw aria-hidden className="button__icon" />}
          onClick={ctx.restoreDefaultScenario}
        >
          {t("template.presets.restoreDefaultScenario")}
        </Button>
        <Button className="chat-setup-sheet__done" onClick={onClose} variant="primary">
          {t("conversation.mobile.done")}
        </Button>
      </div>
    </BottomSheet>
  );
}
