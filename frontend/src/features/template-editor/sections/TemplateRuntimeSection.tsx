import { useI18n } from "../../../shared/i18n";
import type { MemoryMode } from "../../../shared/platform/types";
import { definePageSection, FilePicker, Select, Switch, TextInput, type PageSectionProps } from "../../../shared/ui";
import { characterOutfitGroups, type TemplateEditorContext, type TemplateSectionSlot } from "../templateContext";

export function TemplateRuntimeSection({ ctx }: PageSectionProps<TemplateEditorContext>) {
  const { t } = useI18n();
  const selectedBehavior = ctx.sessionBehaviors.find((item) => item.behaviorId === ctx.behaviorId);

  return (
    <div className="template-runtime-fields">
      {ctx.sessionBehaviors.length > 0 || ctx.behaviorId ? (
        <label className="template-side-field">
          <span className="template-side-field__label">{t("launch.sessionBehavior")}</span>
          <Select
            aria-label={t("launch.sessionBehavior")}
            disabled={Boolean(ctx.conversationId)}
            onChange={(event) => ctx.selectBehaviorId(event.target.value)}
            value={ctx.behaviorId}
          >
            <option value="">{t("launch.sessionBehaviorDefault")}</option>
            {ctx.sessionBehaviors.map((item) => (
              <option key={item.behaviorId} value={item.behaviorId}>
                {item.name}
              </option>
            ))}
            {ctx.behaviorId && !selectedBehavior ? <option value={ctx.behaviorId}>{ctx.behaviorId}</option> : null}
          </Select>
          <span className="ui-hint">{selectedBehavior?.description || t("launch.sessionBehaviorHint")}</span>
        </label>
      ) : null}
      <label className="template-side-field" data-standalone-gpu="true">
        <span className="template-side-field__label">{t("chat.memoryMode.label")}</span>
        <Select
          aria-label={t("chat.memoryMode.label")}
          onChange={(event) => ctx.setMemoryMode(event.target.value as MemoryMode)}
          value={ctx.memoryMode}
        >
          <option value="isolated">{t("chat.memoryMode.isolated")}</option>
          <option value="shared">{t("chat.memoryMode.shared")}</option>
          <option value="inherit_readonly">{t("chat.memoryMode.inheritReadonly")}</option>
        </Select>
        <span className="ui-hint">
          {t(
            ctx.memoryMode === "shared"
              ? "chat.memoryMode.sharedHint"
              : ctx.memoryMode === "inherit_readonly"
                ? "chat.memoryMode.inheritReadonlyHint"
                : "chat.memoryMode.isolatedHint",
          )}
        </span>
      </label>
      <div className="template-side-field">
        <div className="template-sprite-heading">
          <label className="template-side-field__label" htmlFor="template-auto-outfit-switch">
            {t("launch.autoOutfitSwitch")}
          </label>
          <Switch
            aria-label={t("launch.autoOutfitSwitch")}
            checked={ctx.autoOutfitSwitch}
            id="template-auto-outfit-switch"
            onChange={(event) => ctx.setAutoOutfitSwitch(event.currentTarget.checked)}
          />
        </div>
      </div>
      {ctx.selectedCharacterRecords
        .map((character) => ({ character, groups: characterOutfitGroups(character) }))
        .filter(({ groups }) => groups.length > 1)
        .map(({ character, groups }) => (
          <label className="template-side-field" key={character.name}>
            <span className="template-side-field__label">
              {t("launch.initialOutfits")} · {character.name}
            </span>
            <Select
              aria-label={`${t("launch.initialOutfits")} · ${character.name}`}
              onChange={(event) =>
                ctx.setInitialOutfits((current) => {
                  const next = { ...current };
                  if (event.target.value) {
                    next[character.name] = event.target.value;
                  } else {
                    delete next[character.name];
                  }
                  return next;
                })
              }
              value={ctx.initialOutfits[character.name] ?? ""}
            >
              <option value="">{t("launch.initialOutfitDefault")}</option>
              {groups.map((group) => (
                <option key={group} value={group}>
                  {group}
                </option>
              ))}
            </Select>
          </label>
        ))}
      <div className="template-side-field">
        <div className="template-sprite-heading">
          <label className="template-side-field__label" htmlFor="template-initial-sprite">
            {t("template.field.initSprite")}
          </label>
          <Switch
            aria-label={t("template.field.showInitialSprite")}
            checked={ctx.showInitialSprite}
            onChange={(event) => ctx.setShowInitialSprite(event.target.checked)}
            title={t("template.field.showInitialSprite")}
          />
        </div>
        <FilePicker
          acceptedExtensions={[".gif", ".jpeg", ".jpg", ".png", ".webp"]}
          disabled={!ctx.showInitialSprite}
          id="template-initial-sprite"
          onChange={(event) => ctx.setInitSpritePath(event.target.value)}
          onPathChange={ctx.setInitSpritePath}
          pickLabel={t("common.chooseFile")}
          pickerTitle={t("template.field.initSprite")}
          readOnly={false}
          value={ctx.initSpritePath}
        />
      </div>
      {!ctx.createOnly && !ctx.conversationId && (
        <label className="template-side-field">
          <span className="template-side-field__label">{t("template.field.historyFile")}</span>
          <TextInput onChange={(event) => ctx.setHistoryPath(event.target.value)} value={ctx.historyPath} />
        </label>
      )}
    </div>
  );
}

export const pageSection = definePageSection<TemplateEditorContext, TemplateSectionSlot>({
  Component: TemplateRuntimeSection,
  id: "runtime",
  order: 20,
  slot: "sidebar",
});
