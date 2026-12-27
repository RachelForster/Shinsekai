import { useMemo, useState } from "react";
import { Check, ChevronRight, Play, Plus, Settings2 } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { useI18n } from "../../shared/i18n";
import { formatCharacterDisplayName } from "../../shared/i18n/domainLabels";
import { findSelfPersona, isSelfPersonaCharacter } from "../../shared/playerCharacterOptions";
import { usePluginPageSectionDescriptors } from "../../shared/plugin/PluginPageSections";
import { AsyncButton, PageSectionHost, QueryErrorState, Switch, TextInput } from "../../shared/ui";
import { SmartSpriteRecommendBanner } from "../template-editor/SmartSpriteRecommendBanner";
import { updateCharacterRoles } from "../template-editor/characterRoles";
import {
  useTemplateEditorController,
  type TemplateEditorPageProps,
} from "../template-editor/controllers/useTemplateEditorController";
import { validateCharacterCount } from "../template-editor/setupSpec";
import type { TemplateEditorContext, TemplateSectionSlot } from "../template-editor/templateContext";
import { TEMPLATE_EDITOR_SECTION_MAP } from "../template-editor/templateSections";
import "../template-editor/TemplateEditorPage.css";
import "../template-editor/TemplateSetupLayout.css";
import { MobileNormalChatDialogs } from "./MobileNormalChatDialogs";
import {
  MobileSetupCard,
  MobileSetupFact,
  MobileSetupFooter,
  MobileSetupHeading,
  MobileSetupRow,
} from "./MobileSetupChrome";
import {
  CharacterPortrait,
  MobileCastPickerSheet,
  MobileScenarioSheet,
  MobileTemplateSheet,
} from "./MobileSetupSheets";
import "./MobileChatSetup.css";

/** The blocks this screen draws itself; every other block keeps the template editor's own form. */
const REDESIGNED_BLOCKS: ReadonlySet<string> = new Set([
  "characters",
  "preset-prompts",
  "system-prompt",
  "user-prompt",
]);
/** The options a plugin's kind of chat declares for itself. */
const OWN_OPTIONS_BLOCK = "behavior-config";
const MAIN: TemplateSectionSlot = "main";

export interface MobileNormalChatSetupProps {
  editorProps: TemplateEditorPageProps;
  kindLabel: string;
  onBack: () => void;
  onNext: () => void;
  onTitleChange: (title: string) => void;
  /** 2 and 3 are steps of a new chat; "edit" is the settings of an existing chat, all on one screen. */
  step: 2 | 3 | "edit";
  title: string;
}

export function MobileNormalChatSetup({
  editorProps,
  kindLabel,
  onBack,
  onNext,
  onTitleChange,
  step,
  title,
}: MobileNormalChatSetupProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const ctx = useTemplateEditorController(editorProps);
  const [castOpen, setCastOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [scenarioOpen, setScenarioOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(step === "edit");
  const [stepError, setStepError] = useState("");

  const constraints = ctx.setup.characterConstraints;
  const blockIds = new Set<string>(ctx.setup.blocks.map((block) => block.blockId));
  const selfPersona = findSelfPersona(ctx.characters);
  const player = ctx.effectivePlayerCharacter;
  const cast = ctx.selectedCharacters.filter((name) => name !== selfPersona?.name);
  /** The characters that answer: everyone in the chat but the one the user plays. */
  const npcs = cast.filter((name) => name !== player);
  const nameOf = (name: string) => {
    const character = ctx.characterByName.get(name);
    return character ? formatCharacterDisplayName(character, t) : name;
  };
  const scenarioOverride = ctx.setup.blockOverridesById.get("user-prompt");
  const scenarioTitle = scenarioOverride?.title || t("conversation.mobile.scenario");

  const entityId = ctx.templateSelectValue || ctx.draft.id || undefined;
  const sectionExtra = useMemo(() => (ctx.behaviorId ? { behaviorId: ctx.behaviorId } : undefined), [ctx.behaviorId]);
  const pluginSections = usePluginPageSectionDescriptors<TemplateEditorContext, TemplateSectionSlot>(
    { entityId, entityType: "template", extra: sectionExtra, page: "template" },
    {
      context: { entityId, entityType: "template", extra: sectionExtra, page: "template" },
      defaultSlot: "main",
      orderBase: 0,
      preserveDeclaredSlot: true,
    },
  );
  const { kindSections, stageSections } = useMemo(() => {
    const blocks = ctx.setup.blocks.flatMap((block) => {
      const descriptor = REDESIGNED_BLOCKS.has(block.blockId)
        ? undefined
        : TEMPLATE_EDITOR_SECTION_MAP.get(block.blockId);
      return descriptor ? [{ ...descriptor, order: block.order, slot: block.slot }] : [];
    });
    const inSidebar = (section: (typeof pluginSections)[number]) => (section.slot ?? "main") === "sidebar";
    return {
      /** What this kind of chat asks for itself, always in view. */
      kindSections: [
        ...blocks.filter((section) => section.id === OWN_OPTIONS_BLOCK).map((section) => ({ ...section, slot: MAIN })),
        ...pluginSections.filter((section) => !inSidebar(section)),
      ],
      stageSections: [
        ...blocks.filter((section) => section.id !== OWN_OPTIONS_BLOCK),
        ...(ctx.setup.showSidebarSetting ? pluginSections.filter(inSidebar) : []),
      ],
    };
  }, [ctx.setup.blocks, ctx.setup.showSidebarSetting, pluginSections]);

  const commitCast = (
    selected: string[],
    nextPlayer: string,
    options: { dialogue?: boolean; speech?: boolean } = {},
  ) => {
    setStepError("");
    const roles = updateCharacterRoles(
      ctx.selectedCharacters.filter((name) => name !== player),
      selected.filter((name) => name !== nextPlayer),
      ctx.primaryCharacters,
      ctx.characterPromptMode,
    );
    void ctx.confirmCharacterConfig({
      allowPlayerDialogue: options.dialogue ?? ctx.allowPlayerDialogue,
      characterPromptMode: roles.mode,
      playerCharacter: nextPlayer,
      primaryCharacters: roles.primary,
      readPlayerSpeech: options.speech ?? ctx.readPlayerSpeech,
      selectedCharacters: selected,
    });
  };
  const toggleCast = (name: string) => {
    const chosen = ctx.selectedCharacters.includes(name);
    commitCast(
      chosen ? ctx.selectedCharacters.filter((entry) => entry !== name) : [...ctx.selectedCharacters, name],
      chosen && name === player ? "" : player,
    );
  };
  const playAs = (target: string) => {
    const others = ctx.selectedCharacters.filter((name) => name !== selfPersona?.name);
    commitCast(target && target === selfPersona?.name ? [...others, target] : others, target);
  };

  const castError = !blockIds.has("characters")
    ? ""
    : cast.length === 0
      ? t("template.validation.charactersRequired")
      : npcs.length === 0
        ? t("conversation.mobile.castOnlyPlayer")
        : "";
  const goNext = () => {
    const countError = validateCharacterCount(ctx.selectedCharacters.length, constraints);
    if (countError) {
      setStepError(t(countError.key, countError.params));
      return;
    }
    if (castError) {
      setStepError(castError);
      return;
    }
    setStepError("");
    onNext();
  };

  // Step 3 can be opened from the address alone, so it checks the cast again.
  const startError = step === 3 && ctx.sessionRestored && !ctx.isLoading ? castError : "";
  const launchBlocked =
    Boolean(startError) ||
    !ctx.sessionRestored ||
    ctx.catalogsPending ||
    ctx.runtimeClosing ||
    (!ctx.conversationId && ctx.runtimeLaunchDisabled) ||
    ctx.initializationPending ||
    ctx.smartSpritePending;
  const playerOptions = [
    { label: t("player.none"), value: "" },
    ...(selfPersona ? [{ label: formatCharacterDisplayName(selfPersona, t), value: selfPersona.name }] : []),
    ...(player && player !== selfPersona?.name ? [{ label: nameOf(player), value: player }] : []),
  ];

  // Nothing can be chosen until the last options are back, as on the wide page.
  const partProps = { className: "chat-setup__part", ...(ctx.optionsRestored ? undefined : { inert: "" }) };
  const castPart = (
    <div {...partProps}>
      {blockIds.has("characters") ? (
        <MobileSetupCard>
          {cast.map((name) => {
            const character = ctx.characterByName.get(name);
            return (
              <button
                aria-label={t("conversation.mobile.removeCharacter", { name: nameOf(name) })}
                aria-pressed
                className="chat-setup-cast"
                disabled={ctx.ensureBriefsPending}
                key={name}
                onClick={() => toggleCast(name)}
                type="button"
              >
                {character ? (
                  <CharacterPortrait character={character} className="chat-setup-cast__avatar" />
                ) : (
                  <span aria-hidden className="chat-setup-cast__avatar" />
                )}
                <span className="chat-setup-cast__name">
                  {character ? nameOf(name) : t("template.character.unavailable", { name })}
                </span>
                {name === player ? (
                  <span className="chat-setup-cast__badge">{t("template.bar.playerBadge")}</span>
                ) : null}
                <span aria-hidden className="chat-setup-cast__tick">
                  <Check />
                </span>
              </button>
            );
          })}
          <MobileSetupRow
            accent
            icon={<Plus />}
            label={t("conversation.mobile.addCharacter")}
            onClick={() => setCastOpen(true)}
          />
        </MobileSetupCard>
      ) : null}
      {blockIds.has("characters") && constraints.allowPlayerCharacter ? (
        <>
          <MobileSetupHeading id="chat-setup-player">{t("conversation.mobile.playAs")}</MobileSetupHeading>
          <div aria-labelledby="chat-setup-player" className="chat-setup-segment" role="radiogroup">
            {playerOptions.map((option) => (
              <button
                aria-checked={option.value === player}
                className="chat-setup-segment__option"
                disabled={ctx.ensureBriefsPending}
                key={option.value || "none"}
                onClick={() => playAs(option.value)}
                role="radio"
                type="button"
              >
                {option.label}
              </button>
            ))}
          </div>
          <MobileSetupCard>
            {player ? (
              <>
                <Switch
                  checked={ctx.allowPlayerDialogue}
                  disabled={ctx.ensureBriefsPending}
                  className="chat-setup-switch"
                  onChange={(event) => commitCast(ctx.selectedCharacters, player, { dialogue: event.target.checked })}
                >
                  {t("player.allowDialogue")}
                </Switch>
                <Switch
                  checked={ctx.readPlayerSpeech}
                  disabled={ctx.ensureBriefsPending}
                  className="chat-setup-switch"
                  onChange={(event) => commitCast(ctx.selectedCharacters, player, { speech: event.target.checked })}
                >
                  {t("player.readSpeech")}
                </Switch>
              </>
            ) : null}
            <MobileSetupRow
              icon={<Settings2 />}
              label={t("conversation.mobile.castDetails")}
              onClick={ctx.openCharacterDialog}
            />
          </MobileSetupCard>
        </>
      ) : null}
      {ctx.setup.showTemplateHeader ? (
        <>
          <MobileSetupHeading>{t("launch.template")}</MobileSetupHeading>
          <MobileSetupCard>
            <MobileSetupRow
              label={ctx.templates.find((item) => item.id === ctx.templateSelectValue)?.name || ctx.draft.name || "—"}
              onClick={() => setTemplateOpen(true)}
            />
          </MobileSetupCard>
        </>
      ) : null}
    </div>
  );

  const promptRows = [
    blockIds.has("preset-prompts") ? (
      <MobileSetupRow
        key="presets"
        label={t("template.bar.presetPrompts")}
        onClick={() => ctx.setUserPromptDialogOpen(true)}
        value={
          ctx.resolvedSelectedPresets.length
            ? t("template.bar.presetsSelectedCount", { count: ctx.resolvedSelectedPresets.length })
            : t("template.bar.noPresets")
        }
      />
    ) : null,
    blockIds.has("system-prompt") ? (
      <MobileSetupRow
        key="system"
        label={t("template.bar.systemPrompt")}
        onClick={() => ctx.setSystemPromptDialogOpen(true)}
        value={ctx.systemStatusPill.label}
      />
    ) : null,
    blockIds.has("user-prompt") ? (
      <MobileSetupRow
        key="scenario"
        label={scenarioTitle}
        onClick={() => setScenarioOpen(true)}
        value={t(ctx.scenarioStatusKey)}
      />
    ) : null,
  ].filter(Boolean);

  const promptPart = (
    <div {...partProps}>
      {kindSections.length ? (
        <div className="chat-setup-more">
          <PageSectionHost ctx={ctx} sections={kindSections} slot="main" />
        </div>
      ) : null}
      {promptRows.length ? (
        <>
          <MobileSetupHeading>{t("conversation.mobile.prompts")}</MobileSetupHeading>
          <MobileSetupCard>{promptRows}</MobileSetupCard>
        </>
      ) : null}
      <SmartSpriteRecommendBanner
        characters={ctx.highSpriteCharacters}
        onEnable={ctx.enableSmartSpriteFromBanner}
        pending={ctx.smartSpritePending}
        visible={ctx.showSmartSpriteBanner}
      />
      {stageSections.length ? (
        <>
          <MobileSetupCard>
            <button
              aria-expanded={moreOpen}
              className="chat-setup-row"
              onClick={() => setMoreOpen((open) => !open)}
              type="button"
            >
              <span className="chat-setup-row__label">{t("template.section.stageRuntime")}</span>
              <ChevronRight aria-hidden className="chat-setup-row__chevron" />
            </button>
          </MobileSetupCard>
          {/* Kept mounted while closed: these sections hold their own unsaved state. */}
          <div className="chat-setup-more" hidden={!moreOpen}>
            <PageSectionHost ctx={ctx} sections={stageSections} slot="main" />
            {ctx.setup.showSidebarSetting ? (
              <aside className="template-options-panel">
                <PageSectionHost ctx={ctx} sections={stageSections} slot="sidebar" />
              </aside>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );

  const startButton = ctx.setup.showLaunchFooter ? (
    <AsyncButton
      disabled={launchBlocked}
      icon={step === "edit" ? undefined : <Play aria-hidden className="button__icon" />}
      loading={ctx.launchPending}
      onClick={() => ctx.handleLaunch(false)}
      variant="primary"
    >
      {t(step === "edit" ? "common.save" : "conversation.mobile.start")}
    </AsyncButton>
  ) : null;
  const blockedReason = !ctx.conversationId && ctx.runtimeLaunchDisabled ? t("conversation.activeHint") : startError;

  return (
    <div className="chat-setup">
      {ctx.failedQuery ? (
        <QueryErrorState
          error={ctx.failedQuery.error}
          onRetry={() => void ctx.failedQuery?.refetch()}
          retryLabel={t("common.retry")}
          title={t("common.operationFailed")}
        />
      ) : ctx.isLoading ? (
        <p className="chat-setup__status" role="status">
          {t("template.loading")}
        </p>
      ) : null}

      {step === 2 ? (
        <>
          <h2 className="chat-setup__title">{t("conversation.mobile.castTitle")}</h2>
          {castPart}
          <MobileSetupFooter error={stepError} onBack={onBack}>
            <AsyncButton disabled={!ctx.optionsRestored} onClick={goNext} variant="primary">
              {t("conversation.next")}
            </AsyncButton>
          </MobileSetupFooter>
        </>
      ) : null}

      {step === 3 ? (
        <>
          <h2 className="chat-setup__title">{t("conversation.mobile.readyTitle")}</h2>
          <label className="chat-setup-field">
            <span className="chat-setup-field__label">{t("conversation.title")}</span>
            <TextInput
              maxLength={120}
              onChange={(event) => onTitleChange(event.target.value)}
              placeholder={t("conversation.titlePlaceholder")}
              value={title}
            />
          </label>
          <MobileSetupCard>
            <MobileSetupFact label={t("conversation.mobile.factKind")} value={kindLabel} />
            <MobileSetupFact label={t("conversation.mobile.factCast")} value={npcs.map(nameOf).join(" · ") || "—"} />
            {constraints.allowPlayerCharacter ? (
              <MobileSetupFact
                label={t("conversation.mobile.playAs")}
                value={player ? nameOf(player) : t("player.none")}
              />
            ) : null}
          </MobileSetupCard>
          {promptPart}
          <MobileSetupFooter error={blockedReason} onBack={onBack}>
            {startButton}
          </MobileSetupFooter>
        </>
      ) : null}

      {step === "edit" ? (
        <>
          {castPart}
          {promptPart}
          <MobileSetupFooter>{startButton}</MobileSetupFooter>
        </>
      ) : null}

      <MobileCastPickerSheet
        characters={ctx.characters.filter((character) => !isSelfPersonaCharacter(character))}
        disabled={ctx.ensureBriefsPending}
        onClose={() => setCastOpen(false)}
        onCreate={() => navigate("/settings/characters")}
        onToggle={toggleCast}
        open={castOpen}
        selected={ctx.selectedCharacters}
      />
      <MobileTemplateSheet ctx={ctx} onClose={() => setTemplateOpen(false)} open={templateOpen} />
      <MobileScenarioSheet
        ctx={ctx}
        onClose={() => setScenarioOpen(false)}
        open={scenarioOpen}
        placeholder={scenarioOverride?.placeholder || t("template.presets.basePromptPlaceholder")}
        title={scenarioTitle}
      />
      <MobileNormalChatDialogs ctx={ctx} />
    </div>
  );
}
