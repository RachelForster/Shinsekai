import { TRANSPARENT_BACKGROUND_NAME } from "../../shared/constants";
import type {
  AppConfig,
  Character,
  DialogFormatOption,
  TemplateGenerateInput,
  TemplateGenerationResult,
  TemplateLaunchSession,
  TemplateSummary,
} from "../../shared/platform/types";
import { compatibleInitialSpritePath } from "../chat-startup/initialSpriteSelection";
import { buildRestoredSessionSnapshot } from "../template-editor/controllers/templateSessionRestore";
import { characterOutfitGroups } from "../template-editor/templateContext";
import {
  buildDefaultTemplateScenario,
  buildTemplateGenerateInput,
  buildTemplateLaunchSession,
  buildTemplateSummary,
  createTemplateDraft,
  DEFAULT_NEW_OUTPUT_FORMAT,
  normalizeTemplateSummary,
  resolveSupportedOutputFormat,
  templateVoiceLanguages,
} from "../template-editor/templateFlow";
import { composeScenarioWithPresets } from "../template-editor/userPromptPresets";

export interface QuickChatSources {
  appConfig?: AppConfig;
  backgroundNames: readonly string[];
  /** Who the user wants to talk to. */
  characterName: string;
  characters: Character[];
  defaultName: string;
  defaultScenario: string;
  dialogFormats?: readonly DialogFormatOption[];
  /** What the setup page would open with: its latest options, or else those of the last chat. */
  lastSession: TemplateLaunchSession | null;
  mobileAccessEnabled: boolean;
  /** The player remembered from the last new chat: `undefined` when none was ever recorded, "" for nobody. */
  rememberedPlayer?: string;
  templates: TemplateSummary[];
}

export interface QuickChatPlan {
  /** What to ask the prompt generator for. `null` when the user's own prompt for this cast is used as it is. */
  generateInput: TemplateGenerateInput | null;
  /** Puts the generated prompt into the launch. Call it without a result when there is nothing to generate. */
  complete: (generated?: TemplateGenerationResult) => { session: TemplateLaunchSession; template: TemplateSummary };
}

function configuredVoiceLanguage(config?: AppConfig): string | undefined {
  const configured = String(config?.system_config.voice_language || "")
    .trim()
    .toLowerCase();
  return templateVoiceLanguages.some((option) => option.value === configured) ? configured : undefined;
}

/** A chat nobody has started yet: the same defaults as an untouched setup page. */
function untouchedSession(sources: QuickChatSources): TemplateLaunchSession {
  return {
    background: TRANSPARENT_BACKGROUND_NAME,
    effectNames: [],
    filenameStub: sources.defaultName,
    historyPath: "",
    initSpritePath: "",
    maxDialogItems: 0,
    maxSpeechChars: 0,
    outputFormat: DEFAULT_NEW_OUTPUT_FORMAT,
    roomId: "",
    scenario: "",
    selectedCharacters: [],
    system: "",
    templateFileDropdown: "",
    useCg: false,
    useChoice: true,
    useCot: false,
    useEffect: true,
    useNarration: true,
    useStat: true,
    useTranslation: true,
    voiceLanguage: "ja",
  };
}

function isSameCast(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((name) => right.includes(name));
}

/**
 * Turns "talk to this character" into everything a new chat needs, without asking.
 * The options follow the last chat; what was written for another cast (its scenario and prompt) does not.
 */
export function planQuickChat(sources: QuickChatSources): QuickChatPlan {
  const { characterName, characters, dialogFormats } = sources;
  const launchSession = sources.lastSession ?? untouchedSession(sources);
  const last = buildRestoredSessionSnapshot({
    availableOutputFormats: dialogFormats,
    createOnly: true,
    defaultName: sources.defaultName,
    launchSession,
    templates: sources.templates,
  });

  const wantedPlayer = sources.rememberedPlayer ?? last.playerCharacter;
  const playerCharacter =
    wantedPlayer !== characterName && characters.some((item) => item.name === wantedPlayer) ? wantedPlayer : "";
  const cast = playerCharacter ? [characterName, playerCharacter] : [characterName];
  const player = {
    allowPlayerDialogue: last.allowPlayerDialogue,
    playerCharacter,
    readPlayerSpeech: Boolean(playerCharacter && playerCharacter === last.playerCharacter && last.readPlayerSpeech),
  };

  const sameCast = isSameCast(last.selectedCharacters, cast);
  const lastScenario = String(last.draft.baseScenario ?? "");
  const baseScenario =
    sameCast && lastScenario.trim() ? lastScenario : buildDefaultTemplateScenario(cast, sources.defaultScenario);
  const appliedPresets = last.draft.appliedPresets ?? [];
  const selectedPresetIds = appliedPresets.map((preset) => preset.id);
  const scenario = composeScenarioWithPresets(baseScenario, appliedPresets);
  const outputFormat = resolveSupportedOutputFormat(last.outputFormat, dialogFormats, DEFAULT_NEW_OUTPUT_FORMAT);
  const backgroundName = sources.backgroundNames.includes(last.selectedBackground)
    ? last.selectedBackground
    : TRANSPARENT_BACKGROUND_NAME;

  const initialOutfits: Record<string, string> = {};
  for (const character of characters) {
    const chosen = cast.includes(character.name) ? last.initialOutfits?.[character.name] : undefined;
    if (chosen && characterOutfitGroups(character).includes(chosen)) {
      initialOutfits[character.name] = chosen;
    }
  }

  const options = {
    useCg: last.useCg,
    useChoice: last.useChoice,
    useCot: last.useCot,
    useEffect: last.useEffectPrompt,
    useNarration: last.useNarration,
    useStat: last.useStat,
    useTranslation: last.useTranslation,
  };
  const runtime = {
    historyPath: "",
    initSpritePath: compatibleInitialSpritePath({
      characters,
      path: last.initSpritePath,
      preserveUnknown: false,
      selectedCharacters: cast,
    }),
    maxDialogItems: last.maxDialogItems,
    maxSpeechChars: last.maxSpeechChars,
    roomId: last.roomId,
    showInitialSprite: last.showInitialSprite,
    // Making the prompt writes this back to the settings, so it is the one set there, wherever it was last changed.
    voiceLanguage: configuredVoiceLanguage(sources.appConfig) ?? last.voiceLanguage,
  };
  const draft: TemplateSummary = {
    ...createTemplateDraft(sources.defaultName),
    appliedPresets,
    baseScenario,
    outputFormat,
    scenario,
    selectedPresetIds,
  };

  // A prompt written by hand for this very cast stays; it was made for picking pictures by number, as every new chat does.
  const ownSystem =
    sameCast && last.systemManuallyEdited && (launchSession.mediaSelectionMode ?? "indexed") === "indexed"
      ? launchSession.system
      : "";
  const generateInput = ownSystem.trim()
    ? null
    : buildTemplateGenerateInput({
        backgroundName,
        characterPromptMode: "full",
        draft,
        effectNames: last.selectedEffects,
        mediaSelectionMode: "indexed",
        options,
        outputFormat,
        primaryCharacters: cast,
        runtime,
        selectedCharacters: cast,
        ...player,
      });

  return {
    complete(generated) {
      const resolvedCast = generated?.resolvedCharacters?.length ? generated.resolvedCharacters : cast;
      const resolvedPlayer = resolvedCast.includes(player.playerCharacter)
        ? player
        : { ...player, playerCharacter: "", readPlayerSpeech: false };
      const finished = normalizeTemplateSummary({
        ...draft,
        ...generated,
        appliedPresets,
        baseScenario,
        mediaSelectionMode: "indexed",
        outputFormat,
        scenario: generated?.scenario || scenario,
        selectedPresetIds,
        system: generated ? (generated.system ?? "") : ownSystem,
      });
      return {
        session: buildTemplateLaunchSession({
          autoOutfitSwitch: last.autoOutfitSwitch,
          backgroundName,
          baseScenario,
          characterPromptMode: "full",
          draft: finished,
          effectNames: last.selectedEffects,
          initialOutfits,
          mediaSelectionMode: "indexed",
          memoryMode: last.memoryMode,
          mobileAccessEnabled: sources.mobileAccessEnabled,
          options,
          outputFormat,
          primaryCharacters: resolvedCast,
          runtime,
          selectedCharacters: resolvedCast,
          selectedTemplateId: "",
          systemManuallyEdited: !generated,
          ...resolvedPlayer,
        }),
        template: { ...buildTemplateSummary(finished), ...resolvedPlayer },
      };
    },
    generateInput,
  };
}
