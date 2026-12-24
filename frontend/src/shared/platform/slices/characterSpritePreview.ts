import { numberedTags, tagContents } from "../../assets/assetText";
import { DEFAULT_SPRITE_GROUP, TAG_PREFIX_SPRITE } from "../../constants";
import type { translateRuntimeMessage } from "../../i18n/runtimeLanguage";
import { PlatformRequestError } from "../errors";
import type { Character, CharactersPlatform, GeneratedCharacterSprite } from "./characterTypes";
import { type BrowserPreviewContext, delay } from "./previewContext";

type PreviewTranslator = (
  key: Parameters<typeof translateRuntimeMessage>[0],
  values?: Record<string, string | number>,
) => string;

type CharacterSpritePreviewMethods = Pick<
  CharactersPlatform,
  | "planSprites"
  | "renderSprite"
  | "getSpriteMouthSetup"
  | "configureSpriteMouth"
  | "importSpriteMouthModels"
  | "downloadSpriteMouthModels"
  | "installSpriteMouthRuntime"
  | "generateSpriteMouth"
  | "readSpriteMouth"
  | "saveSpriteMouths"
  | "removeSpriteMouth"
  | "animateSprite"
  | "analyzeSpriteTransitions"
  | "generateSpriteTransition"
  | "saveSpriteTransitions"
  | "captureSpriteFrame"
  | "removeSpriteBackground"
  | "importGeneratedSprites"
  | "autoLabelSprites"
  | "deleteSpriteVoice"
  | "deleteAllSprites"
  | "deleteSprite"
  | "saveEmotionTags"
  | "saveSpriteScale"
  | "saveSpriteGroups"
  | "autoGroupSprites"
  | "saveSpriteVoiceText"
  | "saveSpriteVoiceType"
  | "uploadSprites"
  | "uploadSpriteVoice"
>;

const PLAN_TAG_KEYS = [
  "plat.preview.char.planTag0",
  "plat.preview.char.planTag1",
  "plat.preview.char.planTag2",
  "plat.preview.char.planTag3",
] as const;

export function createCharacterSpritePreviewSlice(
  ctx: BrowserPreviewContext,
  tr: PreviewTranslator,
): CharacterSpritePreviewMethods {
  const { config } = ctx;
  const generatedSprites = new Map<string, GeneratedCharacterSprite & { imported?: boolean }>();

  return {
    async planSprites(input) {
      const framing = input.referenceImage
        ? ", preserve the reference image's exact framing, crop, camera angle, character scale and screen position throughout, keep all pose changes within the original frame"
        : ", full body, full scene";
      return delay({
        items: Array.from({ length: input.count }, (_, i) => ({
          prompt: `make the character stand and ${["smile warmly with relaxed eyebrows, wave the open right hand beside the head, and rest the relaxed left hand at the side", "furrow the eyebrows slightly, press the lips together thoughtfully, rest the right fingertips on the chin, and place the left hand loosely at the waist", "raise the eyebrows, open the mouth slightly in surprise, and hold both open hands at shoulder height with palms facing forward", "give a confident small smile with slightly narrowed eyes and cross both arms at chest height, with the left hand resting on the right upper arm and the right hand resting on the left upper arm"][i % 4]}${framing}, locked-off static camera, fixed viewpoint and focal length throughout, plain light, sprite`,
          tagging: tr(PLAN_TAG_KEYS[i % 4]),
        })),
      });
    },
    async renderSprite(input) {
      const character = config.characters.find((item) => item.name === input.name);
      if (!character) throw new Error("Character not found");
      const result = {
        ...input,
        taskId: crypto.randomUUID(),
        path: input.referenceImage || character.sprites[0]?.path || "data/sprite/mika/normal.png",
        backgroundRemoved: input.removeBackground !== false,
      };
      generatedSprites.set(result.taskId, result);
      return delay(result);
    },
    async getSpriteMouthSetup() {
      return {
        pythonPath: "",
        version: [],
        missing: [],
        compatible: false,
        runtimeReady: false,
        device: "auto",
        modelDirectory: "",
        modelsReady: false,
        models: [
          { id: "yolov3", ready: false, size: 246354512 },
          { id: "hrnetv2", ready: false, size: 38917560 },
        ],
      };
    },
    async configureSpriteMouth() {
      throw new Error(tr("plat.preview.char.mouthConfigLocal"));
    },
    async importSpriteMouthModels() {
      throw new Error(tr("plat.preview.char.mouthImportLocal"));
    },
    async downloadSpriteMouthModels() {
      throw new Error(tr("plat.preview.char.mouthDownloadLocal"));
    },
    async installSpriteMouthRuntime() {
      throw new Error(tr("plat.preview.char.mouthInstallLocal"));
    },
    async generateSpriteMouth() {
      throw new Error(tr("plat.preview.char.mouthGenerateLocal"));
    },
    async readSpriteMouth() {
      throw new Error(tr("plat.preview.char.mouthReadLocal"));
    },
    async saveSpriteMouths() {
      throw new Error(tr("plat.preview.char.mouthSaveLocal"));
    },
    async removeSpriteMouth() {
      throw new Error(tr("plat.preview.char.mouthRemoveLocal"));
    },
    async animateSprite() {
      throw new PlatformRequestError(tr("plat.preview.char.animateLocalOnly"), 501, "local_app_required");
    },
    async analyzeSpriteTransitions() {
      throw new PlatformRequestError(tr("plat.preview.char.transitionAnalyzeLocal"), 501, "local_app_required");
    },
    async generateSpriteTransition() {
      throw new PlatformRequestError(tr("plat.preview.char.transitionGenerateLocal"), 501, "local_app_required");
    },
    async saveSpriteTransitions() {
      throw new PlatformRequestError(tr("plat.preview.char.transitionSaveLocal"), 501, "local_app_required");
    },
    async captureSpriteFrame(input) {
      const source = generatedSprites.get(input.taskId);
      if (!source || source.name !== input.name || !source.videoPath) throw new Error("Invalid generated video");
      const result = { ...source, taskId: crypto.randomUUID(), frameTime: input.seconds, imported: false };
      generatedSprites.set(result.taskId, result);
      return delay(result);
    },
    async removeSpriteBackground(input) {
      const source = generatedSprites.get(input.taskId);
      if (!source || source.name !== input.name) throw new Error("Invalid generated sprite");
      const result = { ...source, taskId: crypto.randomUUID(), backgroundRemoved: true, imported: false };
      generatedSprites.set(result.taskId, result);
      return delay(result);
    },
    async importGeneratedSprites(input) {
      const character = config.characters.find((item) => item.name === input.name);
      if (!character) throw new Error("Character not found");
      const tags = tagContents(character.emotion_tags, character.sprites.length);
      for (const item of input.items) {
        const result = generatedSprites.get(item.taskId);
        if (!result || result.name !== input.name) throw new Error("Invalid generated sprite");
        if (result.imported) continue;
        if (input.replace) {
          const target = character.sprites[input.replace.index];
          if (input.items.length !== 1 || !target || target.path !== input.replace.path)
            throw new Error("Original sprite changed");
          character.sprites[input.replace.index] = { ...target, path: result.path };
          tags[input.replace.index] = item.tagging;
        } else {
          character.sprites.push({ path: result.path });
          tags.push(item.tagging);
        }
        result.imported = true;
      }
      character.emotion_tags = numberedTags(TAG_PREFIX_SPRITE, tags);
      return delay(character);
    },
    async autoLabelSprites(name) {
      const character = config.characters.find((item) => item.name === name);
      if (!character) {
        throw new Error(`Character not found: ${name}`);
      }
      const tags = tagContents(character.emotion_tags, character.sprites.length);
      let annotatedCount = 0;
      tags.forEach((tag, index) => {
        if (!tag.trim()) {
          tags[index] = tr("plat.preview.char.autoLabelTag");
          annotatedCount += 1;
        }
      });
      character.emotion_tags = numberedTags(TAG_PREFIX_SPRITE, tags);
      return delay({
        annotatedCount,
        failedCount: 0,
        failures: [],
        name,
        scope: "character" as const,
        skippedCount: character.sprites.length - annotatedCount,
        tags: character.emotion_tags,
        totalCount: character.sprites.length,
      });
    },
    async deleteSpriteVoice(name, spriteIndex) {
      const character = config.characters.find((item) => item.name === name);
      if (!character || !character.sprites[spriteIndex]) {
        throw new Error(tr("plat.preview.char.spriteNotFound"));
      }
      character.sprites[spriteIndex] = {
        ...character.sprites[spriteIndex],
        voice_path: "",
        voice_text: "",
      };
      return delay(character);
    },
    async deleteAllSprites(name) {
      const character = config.characters.find((item) => item.name === name);
      if (!character) {
        throw new Error(tr("plat.preview.char.notFound", { name }));
      }
      character.sprites = [];
      character.emotion_tags = "";
      return delay(character);
    },
    async deleteSprite(name, spriteIndex) {
      const character = config.characters.find((item) => item.name === name);
      if (!character || !character.sprites[spriteIndex]) {
        throw new Error(tr("plat.preview.char.spriteNotFound"));
      }
      character.sprites = character.sprites.filter((_, index) => index !== spriteIndex);
      const tags = character.emotion_tags
        .split(/\r?\n/)
        .filter(Boolean)
        .filter((_, index) => index !== spriteIndex)
        .map((line, index) => `${TAG_PREFIX_SPRITE} ${index + 1}：${line.split(/：|:/).slice(1).join("：")}`)
        .join("\n");
      character.emotion_tags = tags ? `${tags}\n` : "";
      return delay(character);
    },
    async saveEmotionTags(name, emotionTags) {
      if (!name) {
        throw new Error(tr("plat.preview.char.selectFirst"));
      }
      if (!emotionTags) {
        throw new Error(tr("plat.preview.char.emotionRequired"));
      }
      const character = config.characters.find((item) => item.name === name);
      if (!character) {
        throw new Error(tr("plat.preview.char.missingByColon", { name }));
      }
      character.emotion_tags = emotionTags;
      return delay(character);
    },
    async saveSpriteScale(name, scale) {
      const character = config.characters.find((item) => item.name === name);
      if (!character) {
        throw new Error(tr("plat.preview.char.notFound", { name }));
      }
      character.sprite_scale = scale;
      return delay(character);
    },
    async saveSpriteGroups(input) {
      const character = config.characters.find((item) => item.name === input.name);
      if (!character) {
        throw new Error(tr("plat.preview.char.notFound", { name: input.name }));
      }
      let groups = [...(input.spriteGroups ?? character.sprite_groups ?? [DEFAULT_SPRITE_GROUP])];
      if (!groups.includes(DEFAULT_SPRITE_GROUP)) groups.unshift(DEFAULT_SPRITE_GROUP);
      if (input.renameFrom && input.renameTo && input.renameFrom !== DEFAULT_SPRITE_GROUP) {
        const nextName = input.renameTo.trim();
        if (nextName) {
          groups = groups.map((g) => (g === input.renameFrom ? nextName : g));
          character.sprites = character.sprites.map((s) =>
            (s.group || DEFAULT_SPRITE_GROUP) === input.renameFrom
              ? { ...s, group: nextName === DEFAULT_SPRITE_GROUP ? null : nextName }
              : s,
          );
          if (character.default_sprite_group === input.renameFrom) {
            character.default_sprite_group = nextName;
          }
        }
      }
      if (input.deleteGroup && input.deleteGroup !== DEFAULT_SPRITE_GROUP) {
        groups = groups.filter((g) => g !== input.deleteGroup);
        character.sprites = character.sprites.map((s) =>
          (s.group || DEFAULT_SPRITE_GROUP) === input.deleteGroup ? { ...s, group: null } : s,
        );
        if (character.default_sprite_group === input.deleteGroup) {
          character.default_sprite_group = DEFAULT_SPRITE_GROUP;
        }
      }
      if (input.assignments) {
        for (const [rawIndex, rawGroup] of Object.entries(input.assignments)) {
          const idx = Number(rawIndex);
          if (!Number.isInteger(idx) || !character.sprites[idx]) continue;
          const clean = (rawGroup ?? "").trim();
          const targetGroup = !clean || clean === DEFAULT_SPRITE_GROUP ? null : clean;
          if (targetGroup && !groups.includes(targetGroup)) groups.push(targetGroup);
          character.sprites[idx] = { ...character.sprites[idx], group: targetGroup };
        }
      }
      character.sprite_groups = [
        ...new Set([DEFAULT_SPRITE_GROUP, ...groups.filter((g) => g && g !== DEFAULT_SPRITE_GROUP)]),
      ];
      if (input.defaultSpriteGroup !== undefined) {
        const def = input.defaultSpriteGroup.trim() || DEFAULT_SPRITE_GROUP;
        character.default_sprite_group = def;
        if (!character.sprite_groups.includes(def)) character.sprite_groups.push(def);
      }
      if (input.fallbackToDefaultGroup !== undefined) {
        character.fallback_to_default_group = input.fallbackToDefaultGroup;
      }
      return delay(character);
    },
    async autoGroupSprites(input) {
      const character = config.characters.find((item) => item.name === input.name);
      if (!character) {
        throw new Error(tr("plat.preview.char.notFound", { name: input.name }));
      }
      const assignments: Record<string, string> = {};
      const byGroup = new Map<string, number[]>();
      character.sprites.forEach((sprite, idx) => {
        const current = (sprite.group || "").trim();
        if (current && current !== DEFAULT_SPRITE_GROUP && !input.overwriteExisting) {
          assignments[String(idx)] = current;
          byGroup.set(current, [...(byGroup.get(current) ?? []), idx]);
          return;
        }
        const filename = (sprite.path.split(/[\\/]/).pop() ?? "").replace(/\.[^.]+$/, "");
        const prefixMatch = filename.match(/^([a-zA-Z\u4e00-\u9fa5]+)[_-]/);
        const group = prefixMatch ? prefixMatch[1] : DEFAULT_SPRITE_GROUP;
        assignments[String(idx)] = group;
        byGroup.set(group, [...(byGroup.get(group) ?? []), idx]);
      });
      const spriteGroups = [DEFAULT_SPRITE_GROUP, ...[...byGroup.keys()].filter((g) => g !== DEFAULT_SPRITE_GROUP)];
      const groups = spriteGroups
        .filter((g) => byGroup.has(g))
        .map((group) => ({
          group,
          count: (byGroup.get(group) ?? []).length,
          spriteIndices: byGroup.get(group) ?? [],
        }));
      const changedCount = character.sprites.reduce((acc, sprite, idx) => {
        const prev = (sprite.group || "").trim() || DEFAULT_SPRITE_GROUP;
        const next = assignments[String(idx)] || DEFAULT_SPRITE_GROUP;
        return prev !== next ? acc + 1 : acc;
      }, 0);
      let updatedCharacter: Character | null = null;
      if (input.apply) {
        updatedCharacter = await this.saveSpriteGroups({
          name: character.name,
          spriteGroups,
          assignments,
        });
      }
      return delay({
        characterName: character.name,
        avatarType: input.avatarType || character.avatar_type || "static",
        groups,
        spriteGroups,
        assignments,
        changedCount,
        applied: Boolean(input.apply),
        character: updatedCharacter,
      });
    },
    async saveSpriteVoiceText(name, spriteIndex, voiceText) {
      const character = config.characters.find((item) => item.name === name);
      if (!character || !character.sprites[spriteIndex]) {
        throw new Error(tr("plat.preview.char.spriteNotFound"));
      }
      character.sprites[spriteIndex] = { ...character.sprites[spriteIndex], voice_text: voiceText };
      return delay(character);
    },
    async saveSpriteVoiceType(name, spriteIndex, voiceType) {
      const character = config.characters.find((item) => item.name === name);
      if (!character || !character.sprites[spriteIndex]) {
        throw new Error(tr("plat.preview.char.spriteNotFound"));
      }
      character.sprites[spriteIndex] = {
        ...character.sprites[spriteIndex],
        voice_type: voiceType,
      };
      return delay(character);
    },
    async uploadSprites(input) {
      const character = config.characters.find((item) => item.name === input.name);
      if (!character) {
        throw new Error(tr("plat.preview.char.notFound", { name: input.name }));
      }
      const start = character.sprites.length;
      const groupName = input.group?.trim();
      const targetGroup = !groupName || groupName === DEFAULT_SPRITE_GROUP ? undefined : groupName;
      const nextSprites = input.paths.map((path) => ({
        path: `data/sprite/${character.sprite_prefix}/${path.split(/[\\/]/).pop() ?? path}`,
        ...(targetGroup ? { group: targetGroup } : {}),
      }));
      character.sprites = [...character.sprites, ...nextSprites];
      if (targetGroup) {
        const currentGroups = character.sprite_groups ?? [DEFAULT_SPRITE_GROUP];
        if (!currentGroups.includes(targetGroup)) {
          character.sprite_groups = [...currentGroups, targetGroup];
        }
      }
      const extraTags = input.paths.map((_, index) => `${TAG_PREFIX_SPRITE} ${start + index + 1}：`).join("\n");
      character.emotion_tags = `${input.emotionTags || character.emotion_tags || ""}${extraTags ? `${extraTags}\n` : ""}`;
      return delay(character);
    },
    async uploadSpriteVoice(input) {
      const character = config.characters.find((item) => item.name === input.name);
      if (!character || !character.sprites[input.spriteIndex]) {
        throw new Error(tr("plat.preview.char.spriteNotFound"));
      }
      character.sprites[input.spriteIndex] = {
        ...character.sprites[input.spriteIndex],
        voice_path: input.voicePath,
        voice_text: input.voiceText,
        voice_type: input.voiceType,
      };
      return delay(character);
    },
  };
}
