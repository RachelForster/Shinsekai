import { mergeTierTokens } from "../../../../shared/theme/chat-theme/resolveLayout";
import type { ChatThemeManifest, ChatThemeTierKey, ChatThemeTokens } from "../../../../shared/theme/chatTheme";
import type { EditableThemeBlock } from "./EditorSectionsGeneral";

/** What the editor is writing to: the theme's own settings, or one size tier's overrides. */
export type EditTier = "base" | ChatThemeTierKey;

type Blocks = Record<string, Record<string, unknown> | undefined>;

/** The draft as it looks at a tier, so each field shows the value in effect there. */
export function draftAtTier(draft: ChatThemeManifest, tier: EditTier): ChatThemeManifest {
  if (tier === "base") {
    return draft;
  }
  const merged = mergeTierTokens(draft.tokens, tier);
  return merged ? { ...draft, tokens: { ...merged, tiers: draft.tokens.tiers } } : draft;
}

function withTierBlock(
  tokens: ChatThemeTokens,
  tier: ChatThemeTierKey,
  block: EditableThemeBlock,
  next: Record<string, unknown>,
): ChatThemeTokens {
  const tiers = { ...(tokens.tiers as Record<string, Blocks> | undefined) };
  const tierBlocks: Blocks = { ...tiers[tier] };
  if (Object.keys(next).length > 0) {
    tierBlocks[block] = next;
  } else {
    delete tierBlocks[block];
  }
  if (Object.keys(tierBlocks).length > 0) {
    tiers[tier] = tierBlocks;
  } else {
    delete tiers[tier];
  }
  const result = { ...tokens } as ChatThemeTokens;
  if (Object.keys(tiers).length > 0) {
    result.tiers = tiers as ChatThemeTokens["tiers"];
  } else {
    delete result.tiers;
  }
  return result;
}

function tierBlock(tokens: ChatThemeTokens, tier: ChatThemeTierKey, block: EditableThemeBlock) {
  return { ...(tokens.tiers as Record<string, Blocks> | undefined)?.[tier]?.[block] };
}

export function patchTierBlock(
  tokens: ChatThemeTokens,
  tier: ChatThemeTierKey,
  block: EditableThemeBlock,
  patch: Record<string, unknown>,
): ChatThemeTokens {
  return withTierBlock(tokens, tier, block, { ...tierBlock(tokens, tier, block), ...patch });
}

/** Drops a tier's own value for these fields, so the theme's base value applies there again. */
export function clearTierBlockFields(
  tokens: ChatThemeTokens,
  tier: ChatThemeTierKey,
  block: EditableThemeBlock,
  fields: string[],
): ChatThemeTokens {
  const next = tierBlock(tokens, tier, block);
  for (const field of fields) {
    delete next[field];
  }
  return withTierBlock(tokens, tier, block, next);
}

/** How many fields a tier overrides, for the badge on its tab. */
export function tierOverrideCount(tokens: ChatThemeTokens, tier: ChatThemeTierKey): number {
  const blocks = (tokens.tiers as Record<string, Blocks> | undefined)?.[tier] ?? {};
  return Object.values(blocks).reduce((sum, block) => sum + Object.keys(block ?? {}).length, 0);
}
