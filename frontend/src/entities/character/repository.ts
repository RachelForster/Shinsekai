import { getPlatform } from "../../shared/platform/platform";
import type { Character } from "../config/types";
import type {
  CharacterMemoryExportInput,
  CharacterMemoryImportResult,
  CharacterMemoryListOptions,
  CharacterMemoryRememberOptions,
  CharacterMemorySearchInput,
  ImageAutoLabelResult,
  SaveSpriteGroupsInput,
  ShinsekaiPlatform,
  SpriteVoiceType,
  TaskProgressOptions,
} from "../../shared/platform/types";

export const charactersQueryKey = ["characters"] as const;

export function listCharacters() {
  return getPlatform().characters.list();
}

export function getCharactersRevision() {
  return getPlatform().characters.revision();
}

export function saveCharacter(character: Character, originalName?: string) {
  return getPlatform().characters.save(character, originalName);
}

export function deleteCharacter(name: string, id?: string) {
  return getPlatform().characters.delete(name, id);
}

export function characterDeletionGuard(id: string, action: "status" | "lock" | "unlock") {
  return getPlatform().characters.deletionGuard(id, action);
}

export async function listCharacterDeletionLocks(ids: readonly string[]): Promise<Record<string, boolean>> {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  if (uniqueIds.length === 0) {
    return {};
  }
  const charactersPlatform = getPlatform().characters;
  if (charactersPlatform.listDeletionLocks) {
    const lockedIds = new Set(await charactersPlatform.listDeletionLocks());
    const locks: Record<string, boolean> = {};
    for (const id of uniqueIds) {
      locks[id] = lockedIds.has(id);
    }
    return locks;
  }
  const entries = await Promise.all(
    uniqueIds.map(async (id) => {
      const status = await charactersPlatform.deletionGuard(id, "status");
      return [id, Boolean(status.locked)] as const;
    }),
  );
  return Object.fromEntries(entries);
}

export function resetSelfPersona() {
  return getPlatform().characters.resetSelfPersona();
}

export function importCharacters(items: File[] | string[]) {
  return getPlatform().characters.import(items);
}

export function exportCharacter(name: string) {
  return getPlatform().characters.export(name);
}

export function importCharacterModel(input: Parameters<ShinsekaiPlatform["characters"]["importModel"]>[0]) {
  return getPlatform().characters.importModel(input);
}

export function previewMmdMotion(input: Parameters<ShinsekaiPlatform["characters"]["previewMmdMotion"]>[0]) {
  return getPlatform().characters.previewMmdMotion(input);
}

export function saveMmdMotion(input: Parameters<ShinsekaiPlatform["characters"]["saveMmdMotion"]>[0]) {
  return getPlatform().characters.saveMmdMotion(input);
}

export function importCharacterModelStates(input: Parameters<ShinsekaiPlatform["characters"]["importModelStates"]>[0]) {
  return getPlatform().characters.importModelStates(input);
}

export function bootstrapCharacterModelStates(
  input: Parameters<ShinsekaiPlatform["characters"]["bootstrapModelStates"]>[0],
) {
  return getPlatform().characters.bootstrapModelStates(input);
}

export function deleteCharacterModelStates(input: Parameters<ShinsekaiPlatform["characters"]["deleteModelStates"]>[0]) {
  return getPlatform().characters.deleteModelStates(input);
}

export function saveCharacterModelState(input: Parameters<ShinsekaiPlatform["characters"]["saveModelState"]>[0]) {
  return getPlatform().characters.saveModelState(input);
}

export function ensureCharacterBriefs(names: string[]) {
  return getPlatform().characters.ensureBriefs(names);
}

export function generateCharacterBrief(input: { name: string; setting: string }) {
  return getPlatform().characters.generateBrief(input);
}

export function generateCharacterSetting(input: { name: string; setting: string }) {
  return getPlatform().characters.generateSetting(input);
}

export function translateCharacterFields(input: { characterSetting: string; emotionTags: string; name: string }) {
  return getPlatform().characters.translateFields(input);
}

export function getMem0Status() {
  return getPlatform().characters.getMem0Status();
}

export function listCharacterMemories(name: string, options?: CharacterMemoryListOptions) {
  return options ? getPlatform().characters.listMemories(name, options) : getPlatform().characters.listMemories(name);
}

export function exportCharacterMemories(input: CharacterMemoryExportInput) {
  return getPlatform().characters.exportMemories(input);
}

export function searchCharacterMemories(input: CharacterMemorySearchInput) {
  return getPlatform().characters.searchMemories(input);
}

export function rememberCharacterMemory(name: string, content: string, options?: CharacterMemoryRememberOptions) {
  return options
    ? getPlatform().characters.remember(name, content, options)
    : getPlatform().characters.remember(name, content);
}

export function deleteCharacterMemory(name: string, memoryId: string, options?: { sessionId?: string }) {
  return options
    ? getPlatform().characters.deleteMemory(name, memoryId, options)
    : getPlatform().characters.deleteMemory(name, memoryId);
}

export function deleteCharacterMemories(name: string, memoryIds: string[], options?: { sessionId?: string }) {
  return options
    ? getPlatform().characters.deleteMemories(name, memoryIds, options)
    : getPlatform().characters.deleteMemories(name, memoryIds);
}

export function pinCharacterMemory(input: { name: string; memoryId: string; pinned: boolean; sessionId?: string }) {
  return getPlatform().characters.pinMemory(input);
}

export function awakenCharacterMemory(input: { name: string; memoryId: string; sessionId?: string }) {
  return getPlatform().characters.awakenMemory(input);
}

export function previewCharacterMemoryImport(name: string, items: File[]) {
  return getPlatform().characters.previewMemoryImport(name, items);
}

export function importCharacterMemories(
  name: string,
  items: File[],
  options?: TaskProgressOptions<CharacterMemoryImportResult>,
) {
  return getPlatform().characters.importMemories(name, items, options);
}

export function uploadCharacterSprites(input: { emotionTags: string; name: string; paths: string[]; group?: string }) {
  return getPlatform().characters.uploadSprites(input);
}

export function saveCharacterSpriteGroups(input: SaveSpriteGroupsInput) {
  return getPlatform().characters.saveSpriteGroups(input);
}

export function autoGroupCharacterSprites(input: {
  name: string;
  avatarType?: string;
  overwriteExisting?: boolean;
  apply?: boolean;
}) {
  return getPlatform().characters.autoGroupSprites(input);
}

export function autoLabelCharacterSprites(name: string, options?: TaskProgressOptions<ImageAutoLabelResult>) {
  return getPlatform().characters.autoLabelSprites(name, options);
}

export function planCharacterSprites(...args: Parameters<ShinsekaiPlatform["characters"]["planSprites"]>) {
  return getPlatform().characters.planSprites(...args);
}

export function renderCharacterSprite(...args: Parameters<ShinsekaiPlatform["characters"]["renderSprite"]>) {
  return getPlatform().characters.renderSprite(...args);
}

export function animateCharacterSprite(...args: Parameters<ShinsekaiPlatform["characters"]["animateSprite"]>) {
  return getPlatform().characters.animateSprite(...args);
}

export const spriteMouthRepository = {
  status: () => getPlatform().characters.getSpriteMouthSetup(),
  configure: (...args: Parameters<ShinsekaiPlatform["characters"]["configureSpriteMouth"]>) =>
    getPlatform().characters.configureSpriteMouth(...args),
  importModels: (...args: Parameters<ShinsekaiPlatform["characters"]["importSpriteMouthModels"]>) =>
    getPlatform().characters.importSpriteMouthModels(...args),
  download: (...args: Parameters<ShinsekaiPlatform["characters"]["downloadSpriteMouthModels"]>) =>
    getPlatform().characters.downloadSpriteMouthModels(...args),
  install: (...args: Parameters<ShinsekaiPlatform["characters"]["installSpriteMouthRuntime"]>) =>
    getPlatform().characters.installSpriteMouthRuntime(...args),
  generate: (...args: Parameters<ShinsekaiPlatform["characters"]["generateSpriteMouth"]>) =>
    getPlatform().characters.generateSpriteMouth(...args),
  read: (...args: Parameters<ShinsekaiPlatform["characters"]["readSpriteMouth"]>) =>
    getPlatform().characters.readSpriteMouth(...args),
  save: (...args: Parameters<ShinsekaiPlatform["characters"]["saveSpriteMouths"]>) =>
    getPlatform().characters.saveSpriteMouths(...args),
  remove: (...args: Parameters<ShinsekaiPlatform["characters"]["removeSpriteMouth"]>) =>
    getPlatform().characters.removeSpriteMouth(...args),
};

export function analyzeSpriteTransitions(
  ...args: Parameters<ShinsekaiPlatform["characters"]["analyzeSpriteTransitions"]>
) {
  return getPlatform().characters.analyzeSpriteTransitions(...args);
}

export function generateSpriteTransition(
  ...args: Parameters<ShinsekaiPlatform["characters"]["generateSpriteTransition"]>
) {
  return getPlatform().characters.generateSpriteTransition(...args);
}

export function saveSpriteTransitions(...args: Parameters<ShinsekaiPlatform["characters"]["saveSpriteTransitions"]>) {
  return getPlatform().characters.saveSpriteTransitions(...args);
}

export function importGeneratedCharacterSprites(
  input: Parameters<ShinsekaiPlatform["characters"]["importGeneratedSprites"]>[0],
) {
  return getPlatform().characters.importGeneratedSprites(input);
}

export function captureCharacterSpriteFrame(
  ...args: Parameters<ShinsekaiPlatform["characters"]["captureSpriteFrame"]>
) {
  return getPlatform().characters.captureSpriteFrame(...args);
}

export function saveCharacterEmotionTags(name: string, emotionTags: string) {
  return getPlatform().characters.saveEmotionTags(name, emotionTags);
}

export function removeCharacterSpriteBackground(
  ...args: Parameters<ShinsekaiPlatform["characters"]["removeSpriteBackground"]>
) {
  return getPlatform().characters.removeSpriteBackground(...args);
}

export function deleteCharacterSprite(name: string, spriteIndex: number) {
  return getPlatform().characters.deleteSprite(name, spriteIndex);
}

export function deleteAllCharacterSprites(name: string) {
  return getPlatform().characters.deleteAllSprites(name);
}

export function saveSpriteScale(name: string, scale: number) {
  return getPlatform().characters.saveSpriteScale(name, scale);
}

export function uploadSpriteVoice(input: {
  name: string;
  spriteIndex: number;
  voicePath: string;
  voiceText: string;
  voiceType?: SpriteVoiceType;
}) {
  return getPlatform().characters.uploadSpriteVoice(input);
}

export function saveSpriteVoiceText(name: string, spriteIndex: number, voiceText: string) {
  return getPlatform().characters.saveSpriteVoiceText(name, spriteIndex, voiceText);
}

export function saveSpriteVoiceType(name: string, spriteIndex: number, voiceType: SpriteVoiceType) {
  return getPlatform().characters.saveSpriteVoiceType(name, spriteIndex, voiceType);
}

export function deleteSpriteVoice(name: string, spriteIndex: number) {
  return getPlatform().characters.deleteSpriteVoice(name, spriteIndex);
}

export function uploadCharacterVoiceReferences(
  ...args: Parameters<ShinsekaiPlatform["characters"]["uploadVoiceReferences"]>
) {
  return getPlatform().characters.uploadVoiceReferences(...args);
}

export function updateCharacterVoiceReferences(
  ...args: Parameters<ShinsekaiPlatform["characters"]["updateVoiceReferences"]>
) {
  return getPlatform().characters.updateVoiceReferences(...args);
}

export function deleteCharacterVoiceReferences(
  ...args: Parameters<ShinsekaiPlatform["characters"]["deleteVoiceReferences"]>
) {
  return getPlatform().characters.deleteVoiceReferences(...args);
}

export function annotateCharacterVoiceReferences(
  ...args: Parameters<ShinsekaiPlatform["characters"]["annotateVoiceReferences"]>
) {
  return getPlatform().characters.annotateVoiceReferences(...args);
}

export function smartPickCharacterVoiceReferences(
  ...args: Parameters<ShinsekaiPlatform["characters"]["smartPickVoiceReferences"]>
) {
  return getPlatform().characters.smartPickVoiceReferences(...args);
}

export function cancelCharacterVoiceReferenceTask(taskId: string) {
  const cancel = getPlatform().characters.cancelVoiceReferenceTask;
  return cancel ? cancel(taskId) : Promise.resolve(undefined);
}
