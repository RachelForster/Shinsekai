import type { BrowserPreviewContext } from "./previewContext";

/** Renames a character in every started preview chat, or takes it out when it was deleted. */
export function replaceConversationCharacter(
  conversations: BrowserPreviewContext["conversations"],
  name: string,
  renamedTo?: string,
) {
  const rewrite = (names: string[]) =>
    names.flatMap((item) => (item !== name ? [item] : renamedTo === undefined ? [] : [renamedTo]));
  for (const { payload } of conversations.values()) {
    payload.characters = rewrite(payload.characters);
    if (payload.primaryCharacters) payload.primaryCharacters = rewrite(payload.primaryCharacters);
    if (payload.playerCharacter === name) payload.playerCharacter = renamedTo ?? "";
  }
}
