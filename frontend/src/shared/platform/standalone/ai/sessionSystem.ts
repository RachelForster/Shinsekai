import type { AppConfig } from "../../slices/configTypes";
import type { TemplateLaunchSession } from "../../slices/workspaceTypes";
import { generateStandaloneTemplateSummary } from "./templateGenerator";

type SessionSystemConfig = Pick<AppConfig, "characters" | "background_list" | "system_config">;

/** Builds the system prompt that matches a saved set of chat options. */
export function generateSessionSystem(session: TemplateLaunchSession, config: SessionSystemConfig): string {
  const generated = generateStandaloneTemplateSummary(
    {
      name: session.filenameStub || "session",
      characters: session.selectedCharacters,
      primaryCharacters: session.primaryCharacters,
      characterPromptMode: session.characterPromptMode,
      backgroundName: session.background,
      effectNames: session.effectNames,
      mediaSelectionMode: session.mediaSelectionMode,
      playerCharacter: session.playerCharacter,
      readPlayerSpeech: session.readPlayerSpeech,
      allowPlayerDialogue: session.allowPlayerDialogue,
      maxDialogItems: session.maxDialogItems,
      maxSpeechChars: session.maxSpeechChars,
      useCg: session.useCg,
      useChoice: session.useChoice,
      useCot: session.useCot,
      useEffect: session.useEffect,
      useNarration: session.useNarration,
      useStat: session.useStat,
      useTranslation: session.useTranslation,
      voiceLanguage: session.voiceLanguage,
      scenario: session.scenario,
    },
    config,
  );
  return generated.system ?? "";
}

/** Replaces a system prompt that was saved before it caught up with the other options. */
export function refreshStaleSessionSystem(
  session: TemplateLaunchSession,
  config: SessionSystemConfig,
): TemplateLaunchSession {
  const { systemStale, ...current } = session;
  if (!systemStale || current.systemManuallyEdited || !current.selectedCharacters.length) {
    return current;
  }
  try {
    return { ...current, system: generateSessionSystem(current, config) || current.system };
  } catch {
    // The cast may be temporarily incomplete; keep the text the user last saw.
    return current;
  }
}
