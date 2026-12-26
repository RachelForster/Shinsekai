import { DEFAULT_CHARACTER_COLOR } from "../../constants";
import { translateRuntimeMessage } from "../../i18n/runtimeLanguage";
import {
  findSelfPersona,
  isSelfPersonaCharacter,
  isSelfPersonaId,
  isSelfPersonaName,
  SELF_PERSONA_ID,
  SELF_PERSONA_SPRITE_PREFIX,
} from "../../playerCharacterOptions";
import { createDeletionGuard } from "./characterDeletionGuard";
import { createCharacterMemoryPreviewSlice } from "./characterMemoryPreview";
import { createCharacterSpritePreviewSlice } from "./characterSpritePreview";
import type { Character, CharactersPlatform } from "./characterTypes";
import { createCharacterVoiceReferencesPreviewPlatform } from "./characterVoiceReferencesPreview";
import { replaceConversationCharacter } from "./previewConversationCast";
import { type BrowserPreviewContext, clone, delay } from "./previewContext";
import { createPreviewUnsupportedError, withPreviewFallback } from "./previewFallback";
import { resetSelfPersonaRecord } from "./selfPersonaReset";

export {
  createAvatarRuntimesPreviewPlatform,
  createCharacterRelationPreviewPlatform,
} from "./characterRelationPreview";

const identity = (name: string) => name.trim().toLowerCase();

export function createCharactersPreviewPlatform(
  ctx: BrowserPreviewContext,
  deletionGuard = createDeletionGuard(),
): CharactersPlatform {
  const { config, getTemplateSession, knowledgeData, setTemplateSession } = ctx;
  const tr = (key: Parameters<typeof translateRuntimeMessage>[0], values?: Record<string, string | number>) =>
    translateRuntimeMessage(key, values, config.system_config.ui_language);

  return withPreviewFallback<CharactersPlatform>("characters", {
    importModelStates: async () => {
      throw createPreviewUnsupportedError("characters", "importModelStates");
    },
    bootstrapModelStates: async () => {
      throw createPreviewUnsupportedError("characters", "bootstrapModelStates");
    },
    importModel: async () => {
      throw createPreviewUnsupportedError("characters", "importModel");
    },
    deleteModelStates: async () => {
      throw createPreviewUnsupportedError("characters", "deleteModelStates");
    },
    saveModelState: async () => {
      throw createPreviewUnsupportedError("characters", "saveModelState");
    },
    deletionGuard,
    async delete(name, id) {
      const target = config.characters.find((character) => character.name === name);
      if (
        (id && target?.id !== id) ||
        ((isSelfPersonaCharacter(target) || isSelfPersonaId(name) || isSelfPersonaName(name)) && id !== SELF_PERSONA_ID)
      ) {
        throw new Error(tr("plat.preview.char.builtinUndeletable", { name }));
      }
      if (target?.id && (await deletionGuard(target.id, "status")).locked) throw new Error(tr("character.lock.locked"));
      config.characters = config.characters.filter((character) => character.name !== name);
      for (const [knowledgeId, data] of knowledgeData) {
        data.characters = data.characters.filter((character) => character.name !== name);
        if (!data.memories.length && !data.characters.length) knowledgeData.delete(knowledgeId);
      }
      const templateSession = getTemplateSession();
      if (templateSession) {
        setTemplateSession({
          ...templateSession,
          playerCharacter: templateSession.playerCharacter === name ? "" : templateSession.playerCharacter,
          selectedCharacters: templateSession.selectedCharacters.filter((selectedName) => selectedName !== name),
          ...(templateSession.primaryCharacters
            ? { primaryCharacters: templateSession.primaryCharacters.filter((primaryName) => primaryName !== name) }
            : {}),
        });
      }
      replaceConversationCharacter(ctx.conversations, name);
    },
    async resetSelfPersona() {
      if ((await deletionGuard(SELF_PERSONA_ID, "status")).locked) throw new Error(tr("character.lock.locked"));
      const character = await resetSelfPersonaRecord(config.characters, (next, originalName) =>
        this.save(next, originalName),
      );
      return delay({ character, filesRemain: false });
    },
    export: (name) => delay(`./data/export/${name}.char`),
    async ensureBriefs(names) {
      const wanted = new Set(names);
      const selected = config.characters.filter((character) => wanted.has(character.name));
      const generatedNames: string[] = [];
      for (const character of selected) {
        if (!character.character_brief?.trim()) {
          character.character_brief = tr("plat.preview.char.briefGenerated", { name: character.name });
          generatedNames.push(character.name);
        }
      }
      return delay({ characters: selected, generatedNames });
    },
    async generateBrief(input) {
      const charName = input.name || tr("plat.preview.char.defaultName");
      return delay({
        characterBrief: tr("plat.preview.char.briefGenerated", { name: charName }),
        message: tr("plat.preview.char.outputSuccess"),
      });
    },
    async generateSetting(input) {
      const charName = input.name || tr("plat.preview.char.defaultName");
      return delay({
        characterBrief: tr("plat.preview.char.briefGenerated", { name: charName }),
        characterSetting: tr("plat.preview.char.settingGenerated", { name: charName }),
        message: tr("plat.preview.char.outputSuccess"),
      });
    },
    import: async (items) => {
      const imported = items.map<Character>((item, index) => {
        const label = item instanceof File ? item.name : item.split("/").pop() || `character-${index + 1}`;
        return {
          avatar_type: "static",
          avatars: {},
          character_brief: "",
          relation_graph: { nodes: [], edges: [] },
          character_setting: tr("plat.preview.char.importedSetting"),
          color: DEFAULT_CHARACTER_COLOR,
          emotion_tags: "",
          name: `Imported ${index + 1}`,
          pronunciation_map: {},
          speech_speed: 1,
          speech_volume: 1,
          sprite_prefix: label.replace(/\W+/g, "_") || "imported",
          sprite_scale: 1,
          sprites: [],
        };
      });
      config.characters.push(...imported);
      return delay(imported);
    },
    list: () => delay(config.characters),
    revision: () => delay(JSON.stringify(config.characters)),
    async save(character, originalName) {
      const idIndex = character.id ? config.characters.findIndex((item) => item.id === character.id) : -1;
      let index =
        idIndex >= 0
          ? idIndex
          : originalName
            ? config.characters.findIndex((item) => item.name === originalName)
            : config.characters.findIndex((item) => item.name === character.name);
      if (index < 0 && !originalName && isSelfPersonaName(character.name)) {
        const existingSelf = findSelfPersona(config.characters);
        if (existingSelf) {
          if (!isSelfPersonaName(existingSelf.name)) {
            throw new Error(tr("plat.preview.char.duplicateName", { name: character.name }));
          }
          index = config.characters.indexOf(existingSelf);
        }
      }
      const existing = index >= 0 ? clone(config.characters[index]) : undefined;
      const existingIsSelf = (existing ? isSelfPersonaCharacter(existing) : false) || isSelfPersonaId(character.id);
      if (existing && !existingIsSelf && isSelfPersonaName(character.name)) {
        throw new Error(tr("plat.preview.char.duplicateName", { name: character.name }));
      }
      const effectiveOriginalName = existing ? existing.name : originalName;
      const duplicateIndex = config.characters.findIndex(
        (item, itemIndex) => item.name === character.name && itemIndex !== index,
      );
      if (duplicateIndex >= 0) {
        throw new Error(tr("plat.preview.char.duplicateName", { name: character.name }));
      }
      const relationGraph = clone(
        (index >= 0 ? config.characters[index].relation_graph : character.relation_graph) ?? {
          nodes: [],
          edges: [],
        },
      );
      const migratedGraphs = new Map<number, NonNullable<Character["relation_graph"]>>();
      if (index >= 0 && effectiveOriginalName && effectiveOriginalName !== character.name) {
        for (const [characterIndex, currentChar] of config.characters.entries()) {
          const graph = clone(currentChar.relation_graph ?? { nodes: [], edges: [] });
          graph.nodes = graph.nodes.map((node) => ({
            ...node,
            key: identity(node.key) === identity(effectiveOriginalName) ? character.name : node.key,
          }));
          if (new Set(graph.nodes.map((node) => identity(node.key))).size !== graph.nodes.length) {
            throw new Error("Node keys must be unique");
          }
          graph.edges = graph.edges.map((edge) => ({
            ...edge,
            source: identity(edge.source) === identity(effectiveOriginalName) ? character.name : edge.source,
            target: identity(edge.target) === identity(effectiveOriginalName) ? character.name : edge.target,
          }));
          migratedGraphs.set(characterIndex, graph);
        }
      }
      const savedCharacter = {
        ...existing,
        ...clone(character),
        ...(existingIsSelf
          ? {
              id: SELF_PERSONA_ID,
              is_builtin: true,
              pinned: true,
              undeletable: true,
            }
          : existing?.id
            ? { id: existing.id }
            : { id: character.id || crypto.randomUUID() }),
        color: character.color.trim() || DEFAULT_CHARACTER_COLOR,
        emotion_tags: character.emotion_tags ?? (index >= 0 ? config.characters[index].emotion_tags : ""),
        gpt_model_path: character.gpt_model_path?.trim() || "",
        prompt_lang: character.prompt_lang?.trim() || "",
        prompt_text: character.prompt_text?.trim() || "",
        refer_audio_path: character.refer_audio_path?.trim() || "",
        sovits_model_path: character.sovits_model_path?.trim() || "",
        sprite_prefix: character.sprite_prefix.trim() || (existingIsSelf ? SELF_PERSONA_SPRITE_PREFIX : "temp"),
        sprite_scale: character.sprite_scale ?? (index >= 0 ? config.characters[index].sprite_scale : 1),
        sprites:
          index >= 0
            ? config.characters[index].sprites.map((sprite, spriteIndex) => ({
                ...sprite,
                group:
                  character.sprites[spriteIndex]?.group !== undefined
                    ? character.sprites[spriteIndex]?.group
                    : sprite.group,
                portrait_crop:
                  character.sprites[spriteIndex]?.portrait_crop === null
                    ? null
                    : (character.sprites[spriteIndex]?.portrait_crop ?? sprite.portrait_crop),
              }))
            : [],
        character_setting: character.character_setting.trim(),
        relation_graph: migratedGraphs.get(index) ?? relationGraph,
      };
      for (const [characterIndex, graph] of migratedGraphs) {
        if (characterIndex !== index) config.characters[characterIndex].relation_graph = graph;
      }
      if (index >= 0) {
        config.characters[index] = savedCharacter;
      } else {
        config.characters.push(savedCharacter);
      }
      if (effectiveOriginalName && effectiveOriginalName !== savedCharacter.name) {
        for (const data of knowledgeData.values()) {
          const oldBinding = data.characters.find((item) => item.name === effectiveOriginalName);
          if (!oldBinding) continue;
          const targetBinding = data.characters.find((item) => item.name === savedCharacter.name);
          if (targetBinding) {
            targetBinding.createdAt = [targetBinding.createdAt, oldBinding.createdAt].sort()[0];
            data.characters = data.characters.filter((item) => item.name !== effectiveOriginalName);
          } else {
            oldBinding.name = savedCharacter.name;
          }
        }
      }
      const templateSession = getTemplateSession();
      if (templateSession && effectiveOriginalName && effectiveOriginalName !== savedCharacter.name) {
        setTemplateSession({
          ...templateSession,
          playerCharacter:
            templateSession.playerCharacter === effectiveOriginalName
              ? savedCharacter.name
              : templateSession.playerCharacter,
          primaryCharacters: templateSession.primaryCharacters?.map((name) =>
            name === effectiveOriginalName ? savedCharacter.name : name,
          ),
          selectedCharacters: templateSession.selectedCharacters.map((name) =>
            name === effectiveOriginalName ? savedCharacter.name : name,
          ),
        });
      }
      if (effectiveOriginalName && effectiveOriginalName !== savedCharacter.name) {
        replaceConversationCharacter(ctx.conversations, effectiveOriginalName, savedCharacter.name);
      }
      return delay(savedCharacter);
    },
    async translateFields(input) {
      return delay({
        characterSetting: input.characterSetting,
        emotionTags: input.emotionTags,
        name: input.name,
      });
    },
    ...createCharacterMemoryPreviewSlice(ctx, tr),
    ...createCharacterSpritePreviewSlice(ctx, tr),
    ...createCharacterVoiceReferencesPreviewPlatform(ctx),
  });
}
