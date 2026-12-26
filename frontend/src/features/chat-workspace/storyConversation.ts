import type { ConversationSummary } from "../../shared/platform/types";

/** A story chat whose cast is complete starts through the story launch, not the plain one. */
export function startsAsStory(item: ConversationSummary): boolean {
  return item.kind === "story" && !item.requiresCharacterSelection;
}
