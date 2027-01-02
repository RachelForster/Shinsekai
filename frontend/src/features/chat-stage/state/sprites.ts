import type { ChatStageSprite } from "./types";

/** Matches the legacy Qt SpritePanel default. */
export const CHAT_STAGE_SPRITE_SLOT_COUNT = 3;
export const CHAT_STAGE_MOBILE_SPRITE_SLOT_COUNT = 1;

export function chatStageSpriteCharacterName(sprite: ChatStageSprite) {
  return (sprite.characterName ?? sprite.label ?? sprite.id).trim();
}

function validSpriteSlot(value: unknown, slotCount = CHAT_STAGE_SPRITE_SLOT_COUNT): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < slotCount;
}

export function resolvedChatStageSpriteSlot(
  sprite: ChatStageSprite,
  fallbackIndex = 0,
  slotCount = CHAT_STAGE_SPRITE_SLOT_COUNT,
) {
  const normalizedSlotCount = Math.max(1, Math.floor(slotCount));
  if (validSpriteSlot(sprite.slot, normalizedSlotCount)) {
    return sprite.slot;
  }
  return Math.min(Math.max(0, fallbackIndex), normalizedSlotCount - 1);
}

function firstFreeSpriteSlot(sprites: readonly ChatStageSprite[]) {
  const used = new Set(sprites.map((sprite, index) => resolvedChatStageSpriteSlot(sprite, index)));
  for (let slot = 0; slot < CHAT_STAGE_SPRITE_SLOT_COUNT; slot += 1) {
    if (!used.has(slot)) {
      return slot;
    }
  }
  return undefined;
}

function replaceSpriteInSlot(sprites: readonly ChatStageSprite[], nextSprite: ChatStageSprite, slot: number) {
  const characterName = chatStageSpriteCharacterName(nextSprite);
  return [
    ...sprites.filter(
      (sprite, index) =>
        chatStageSpriteCharacterName(sprite) !== characterName && resolvedChatStageSpriteSlot(sprite, index) !== slot,
    ),
    { ...nextSprite, slot },
  ];
}

/**
 * Keeps the display slot stable when the same character changes expression.
 * Array order is LRU order: the most recently shown character is appended.
 */
export function upsertChatStageSprite(sprites: readonly ChatStageSprite[], nextSprite: ChatStageSprite) {
  const characterName = chatStageSpriteCharacterName(nextSprite);
  const existingIndex = sprites.findIndex((sprite) => chatStageSpriteCharacterName(sprite) === characterName);
  const existing = existingIndex >= 0 ? sprites[existingIndex] : undefined;
  const existingSlot = existing ? resolvedChatStageSpriteSlot(existing, existingIndex) : undefined;
  const freeSlot = existingSlot == null ? firstFreeSpriteSlot(sprites) : undefined;
  const requestedSlot = validSpriteSlot(nextSprite.slot) ? nextSprite.slot : undefined;
  const oldestSlot = sprites.length ? resolvedChatStageSpriteSlot(sprites[0], 0) : 0;
  const slot = existingSlot ?? freeSlot ?? requestedSlot ?? oldestSlot;
  return replaceSpriteInSlot(sprites, nextSprite, slot);
}

/** Preserve server-assigned slots on reconnect while repairing old snapshots without slots. */
export function normalizeChatStageSprites(sprites: readonly ChatStageSprite[]) {
  return sprites.reduce<ChatStageSprite[]>((normalized, sprite) => {
    const characterName = chatStageSpriteCharacterName(sprite);
    const existingIndex = normalized.findIndex((item) => chatStageSpriteCharacterName(item) === characterName);
    const existing = existingIndex >= 0 ? normalized[existingIndex] : undefined;
    const existingSlot = existing ? resolvedChatStageSpriteSlot(existing, existingIndex) : undefined;
    const requestedSlot = validSpriteSlot(sprite.slot) ? sprite.slot : undefined;
    const requestedOccupied =
      requestedSlot != null &&
      normalized.some((item, index) => resolvedChatStageSpriteSlot(item, index) === requestedSlot);
    const slot =
      existingSlot ??
      (requestedSlot != null && !requestedOccupied ? requestedSlot : undefined) ??
      firstFreeSpriteSlot(normalized) ??
      requestedSlot ??
      (normalized[0] ? resolvedChatStageSpriteSlot(normalized[0], 0) : 0);
    return replaceSpriteInSlot(
      normalized,
      {
        ...sprite,
        avatarType: sprite.avatarType ?? "static",
        modelUrl: sprite.modelUrl ?? "",
      },
      slot,
    );
  }, []);
}

/** Keep the most recently shown sprites and remap them into a smaller client-side slot set. */
export function limitChatStageSpritesToSlots(
  sprites: readonly ChatStageSprite[],
  slotCount: number,
  preferredSpeaker?: string,
) {
  const normalizedSlotCount = Math.max(1, Math.floor(slotCount));
  let selected = sprites.slice(-normalizedSlotCount);
  const speaker = preferredSpeaker?.trim();
  if (speaker && !selected.some((sprite) => chatStageSpriteCharacterName(sprite) === speaker)) {
    const speakerSprite = sprites.find((sprite) => chatStageSpriteCharacterName(sprite) === speaker);
    if (speakerSprite) {
      selected =
        normalizedSlotCount === 1
          ? [speakerSprite]
          : [...sprites.filter((sprite) => sprite !== speakerSprite).slice(-(normalizedSlotCount - 1)), speakerSprite];
    }
  }
  return selected.map((sprite, slot) => ({ ...sprite, slot }));
}

/** Reproduces the legacy Qt axis centers and whole-group centering compensation across `slotCount` axes. */
export function chatStageSpriteAxisCenter(
  sprites: readonly ChatStageSprite[],
  sprite: ChatStageSprite,
  fallbackIndex: number,
  slotCount = CHAT_STAGE_SPRITE_SLOT_COUNT,
) {
  if (!sprites.length) {
    return 50;
  }
  const normalizedSlotCount = Math.max(1, Math.floor(slotCount));
  const slots = sprites.map((item, index) => resolvedChatStageSpriteSlot(item, index, normalizedSlotCount));
  const minSlot = Math.min(...slots);
  const maxSlot = Math.max(...slots);
  const slot = resolvedChatStageSpriteSlot(sprite, fallbackIndex, normalizedSlotCount);
  const compensation = 0.5 - (minSlot + maxSlot + 2) / (2 * normalizedSlotCount);
  return ((slot + 1) / normalizedSlotCount + compensation) * 100;
}
