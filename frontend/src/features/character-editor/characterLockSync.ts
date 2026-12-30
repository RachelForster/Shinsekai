type CharacterLockListener = (characterId: string, locked: boolean) => void;

const listeners = new Set<CharacterLockListener>();

export function notifyCharacterLockChanged(characterId: string, locked: boolean): void {
  if (!characterId) {
    return;
  }
  for (const listener of listeners) {
    listener(characterId, locked);
  }
}

export function subscribeCharacterLockChanged(listener: CharacterLockListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
