import {
  defaultChatStageRuntimeConfig,
  resetChatStageRuntimeThemeAppearance,
  type ChatStageRuntimeConfig,
} from "./runtimeConfig";

/** Stored with the runtime config but set elsewhere on the stage, so the settings panel's reset leaves it alone. */
function settingsOutsidePanel(config: ChatStageRuntimeConfig) {
  const { auto, bgmVolume, effectVolume, longPressTalk, miniAvatarMode } = config;
  return { auto, bgmVolume, effectVolume, longPressTalk, miniAvatarMode };
}

/** Everything the chat settings panel can change, back to its default under the current theme. */
export function resetChatStageRuntimePanelSettings(
  config: ChatStageRuntimeConfig,
  themeColor?: string | null,
): ChatStageRuntimeConfig {
  return {
    ...resetChatStageRuntimeThemeAppearance(defaultChatStageRuntimeConfig, themeColor),
    ...settingsOutsidePanel(config),
  };
}

/** Puts the panel's settings back as they were in `previous`, keeping what changed outside the panel since. */
export function restoreChatStageRuntimePanelSettings(
  config: ChatStageRuntimeConfig,
  previous: ChatStageRuntimeConfig,
): ChatStageRuntimeConfig {
  return { ...previous, ...settingsOutsidePanel(config) };
}
