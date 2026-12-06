import type { Character } from "../../slices/characterTypes";
import type { ChatStat } from "../../slices/chatTypes";
import type { Background } from "../../slices/workspaceTypes";
import { isVfsPath } from "../storage/vfsBlobRegistry";
import { importBgPackage } from "./bgPackageImport";
import { importCharPackage } from "./charPackageCodec";

export const BUNDLED_STARTER_CHAR_PACKAGE_URL = new URL(
  "../../../../../../assets/starter/hoshina/hoshina.char",
  import.meta.url,
).href;

export const BUNDLED_STARTER_BG_PACKAGE_URL = new URL(
  "../../../../../../assets/starter/hoshina/observatory.bg",
  import.meta.url,
).href;

export const BUNDLED_STARTER_SPRITE_URL = new URL(
  "../../../../../../assets/starter/hoshina/hoshina_01_greeting.webp",
  import.meta.url,
).href;

export const STARTER_REF_AUDIO_PROMPT_TEXT = "大家好，欢迎来到新世界程序。希望大家在这里玩得开心哦。";
export const STARTER_REF_AUDIO_PROMPT_LANG = "zh";
export const STARTER_HOSHINA_PORTRAIT_CROP = { x: 0.5, y: 0.27, zoom: 1.65 } as const;

const bundledPresetCharUrls = import.meta.glob<string>("../../../../../presets/*.char", {
  eager: true,
  import: "default",
  query: "?url",
});

export const STARTER_CHARACTER_NAME = "Hoshina";
export const STARTER_BACKGROUND_NAME = "Starlight Observatory";

const STARTER_EMOTION_TAGS = [
  "Sprite 1: Warm welcoming smile, raising her right hand in a gentle wave",
  "Sprite 2: Bright joyful laugh, eyes curved happily with cheerful energy",
  "Sprite 3: Shy blush, glancing slightly aside with a soft bashful smile",
  "Sprite 4: Curious listening, sparkling eyes full of attentive anticipation",
  "Sprite 5: Thoughtful pause, resting a finger near her chin in quiet reflection",
  "Sprite 6: Surprised widen, eyes opened wide in pleasant astonishment",
  "Sprite 7: Gentle comfort, hands lightly clasped while listening warmly",
  "Sprite 8: Playful wink, lively and confident mischievous smile",
  "Sprite 9: Mild pout, puffed cheeks in affectionate mock protest",
  "Sprite 10: Earnest explanation, index finger raised while guiding carefully",
].join("\n");

export function resolveBundledStarterAssetUrl(rawPath: string): string | null {
  if (!rawPath) return null;
  const clean = rawPath.trim().replace(/\\/g, "/");
  if (!clean || clean.startsWith("data:") || clean.startsWith("blob:")) {
    return null;
  }

  const fileName = clean.split(/[?#]/)[0].split("/").pop() ?? "";
  if (!fileName) return null;

  if (
    /^present_example(?:-[a-z0-9_-]{6,16})?\.[a-z]+$/i.test(fileName) ||
    /^hoshina_01_greeting(?:-[a-z0-9_-]{6,12})?\.(?:webp|png|jpe?g)$/i.test(fileName)
  ) {
    return BUNDLED_STARTER_SPRITE_URL;
  }
  return null;
}

export function createStarterCharacter(): Character {
  return {
    name: STARTER_CHARACTER_NAME,
    color: "#f472b6",
    sprite_prefix: "starter_hoshina",
    avatar_type: "static",
    avatars: {},
    portrait_crop: { ...STARTER_HOSHINA_PORTRAIT_CROP },
    sprites: [
      {
        path: BUNDLED_STARTER_SPRITE_URL,
        group: "Casual",
        portrait_crop: { ...STARTER_HOSHINA_PORTRAIT_CROP },
      },
    ],
    sprite_groups: ["Casual"],
    default_sprite_group: "Casual",
    fallback_to_default_group: true,
    sprite_scale: 1,
    emotion_tags: STARTER_EMOTION_TAGS,
    character_brief:
      "Guide of the Shinsekai Observatory—warm, observant, and eager to listen to every traveler's story.",
    character_setting: [
      "Name: Hoshina",
      "Role: Attendant guide at the Shinsekai Observatory, welcoming newly arrived travelers and helping tune voices and stage settings.",
      "Appearance: Waist-length pastel pink hair styled in twin half-buns with slender braids, golden star hairclips, a double-chain star bracelet on her right wrist, and a sheer white bow-collar dress.",
      "Personality: Gentle, attentive, and lightly playful; loves collecting memories and scenery from the worlds travelers have visited.",
      "Speaking style: Light, natural, and interactive, cueing thoughtful stage expressions and story choices at fitting moments.",
    ].join("\n"),
    relation_graph: { nodes: [{ key: STARTER_CHARACTER_NAME }], edges: [] },
    gpt_model_path: "",
    sovits_model_path: "",
    refer_audio_path: "",
    prompt_text: STARTER_REF_AUDIO_PROMPT_TEXT,
    prompt_lang: STARTER_REF_AUDIO_PROMPT_LANG,
    speech_speed: 1,
    speech_volume: 1,
    pronunciation_map: {},
  };
}

export function createStarterBackground(): Background {
  return {
    name: STARTER_BACKGROUND_NAME,
    sprite_prefix: "starter_observatory",
    sprites: [],
    bg_tags:
      "Scene 1: Shinsekai Starlight Observatory, glass dome overlooking a luminous starry sky and astrolabe terrace\n",
    bgm_list: [],
    bgm_tags: "",
  };
}

export function upgradeStarterPresetsInPlace(characters: Character[], backgrounds: Background[]): boolean {
  let mutated = false;
  const starterChar = createStarterCharacter();

  const hoshina = characters.find((c) => c.sprite_prefix === "starter_hoshina");
  if (hoshina) {
    const previousSprites = hoshina.sprites ?? [];
    const needsFallbackRepair =
      !previousSprites.length ||
      previousSprites.some((sp) => !sp.path || (!isVfsPath(sp.path) && sp.path !== BUNDLED_STARTER_SPRITE_URL));
    if (needsFallbackRepair || hoshina.color === "#7dd3fc") {
      if (needsFallbackRepair) {
        hoshina.sprites = previousSprites.length
          ? previousSprites.map((prev) => ({
              ...prev,
              path: isVfsPath(prev.path) ? prev.path : BUNDLED_STARTER_SPRITE_URL,
              group: prev.group || "Casual",
              portrait_crop: prev.portrait_crop ?? { ...STARTER_HOSHINA_PORTRAIT_CROP },
            }))
          : starterChar.sprites.map((sp) => ({ ...sp }));
      }
      hoshina.color = starterChar.color;
      hoshina.portrait_crop = hoshina.portrait_crop ?? { ...STARTER_HOSHINA_PORTRAIT_CROP };
      mutated = true;
    }

    const rawRef = hoshina.refer_audio_path?.trim() ?? "";
    if (rawRef && !isVfsPath(rawRef) && !/^(?:https?:|data:|blob:|\/|\.\/)/i.test(rawRef)) {
      hoshina.refer_audio_path = "";
      mutated = true;
    }
  }

  const observatory = backgrounds.find((b) => b.sprite_prefix === "starter_observatory");
  if (!observatory) {
    backgrounds.push(createStarterBackground());
    mutated = true;
  }

  return mutated;
}

async function fetchArchiveBytes(url: string): Promise<Uint8Array | null> {
  if (typeof fetch !== "function" || !url) {
    return null;
  }
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    return null;
  }
}

export async function loadBundledPresets(
  existingCharacters: Character[],
  existingBackgrounds: Background[] = [],
): Promise<{
  characters: Character[];
  backgrounds: Background[];
}> {
  const characters: Character[] = [];
  const usedNames = new Set(existingCharacters.map((c) => c.name));
  const usedPrefixes = new Set(existingCharacters.map((c) => c.sprite_prefix));

  for (const [, assetUrl] of Object.entries(bundledPresetCharUrls).sort(([a], [b]) => a.localeCompare(b))) {
    const bytes = await fetchArchiveBytes(assetUrl);
    if (!bytes) continue;
    try {
      const imported = await importCharPackage(bytes, [...existingCharacters, ...characters]);
      for (const item of imported) {
        if (!usedNames.has(item.name)) {
          characters.push(item);
          usedNames.add(item.name);
          usedPrefixes.add(item.sprite_prefix);
        }
      }
    } catch {
      // Skip invalid optional build-time .char asset
    }
  }

  if (!characters.length && !usedNames.has(STARTER_CHARACTER_NAME) && !usedPrefixes.has("starter_hoshina")) {
    const charBytes = await fetchArchiveBytes(BUNDLED_STARTER_CHAR_PACKAGE_URL);
    if (charBytes) {
      try {
        const imported = await importCharPackage(charBytes, [...existingCharacters, ...characters]);
        characters.push(...imported);
      } catch {
        characters.push(createStarterCharacter());
      }
    } else {
      characters.push(createStarterCharacter());
    }
  }

  let backgrounds: Background[] = [];
  const bgBytes = await fetchArchiveBytes(BUNDLED_STARTER_BG_PACKAGE_URL);
  if (bgBytes) {
    try {
      backgrounds = await importBgPackage(bgBytes, existingBackgrounds);
    } catch {
      backgrounds = [createStarterBackground()];
    }
  }
  if (!backgrounds.length) {
    backgrounds = [createStarterBackground()];
  }

  return {
    characters,
    backgrounds,
  };
}

export interface PrologueSegment {
  speaker: string;
  speech: string;
  spriteIndex: number;
  narration?: boolean;
}

export interface PrologueStepResult {
  nextStepId: string;
  completed: boolean;
  segments: PrologueSegment[];
  options: string[];
  stats: ChatStat[];
}

export function createInitialPrologueState(characterName: string): {
  stepId: string;
  segments: PrologueSegment[];
  options: string[];
  stats: ChatStat[];
} {
  return {
    stepId: "intro_0",
    segments: [
      {
        speaker: "NARR",
        speech: "星海的微风穿过观测台的玻璃穹顶，光点在舞台中央凝聚成清晰的身影。",
        spriteIndex: 0,
        narration: true,
      },
      {
        speaker: characterName,
        speech:
          "欢迎来到「新世界」交互舞台！哪怕你现在还没有填写任何 API Key，也可以先点击下方选项体验立绘演出、分支剧情与好感度变化；点右上角「AI / 语音配置」填入 API Key 后，就能立刻和我展开无限自由对话啦～",
        spriteIndex: 0,
      },
    ],
    options: [
      "四处看看，这里都可以做什么？",
      "我有自己的角色卡，怎么导入这里？",
      "我想直接配置 API Key 开启自由对话！",
    ],
    stats: [
      { icon: "heart", label: "好感度", value: 20, max: 100 },
      { icon: "sparkles", label: "同步率", value: 35, max: 100 },
    ],
  };
}

export function advancePrologueStep(stepId: string, userInput: string, characterName: string): PrologueStepResult {
  const normalized = userInput.trim();

  if (normalized.includes("重新体验") || normalized.includes("序章")) {
    const initial = createInitialPrologueState(characterName);
    return {
      nextStepId: initial.stepId,
      completed: false,
      segments: initial.segments,
      options: initial.options,
      stats: initial.stats,
    };
  }

  if (stepId === "intro_0") {
    if (normalized.includes("导入") || normalized.includes("角色")) {
      return {
        nextStepId: "intro_import_1",
        completed: false,
        segments: [
          {
            speaker: characterName,
            speech:
              "太棒了！点击右上角「AI / 语音配置」或进入「工作台 -> 角色」页面，就能直接从手机/电脑相册导入桌面版导出的 `.char` 角色包（连同动态立绘、口型同步和参考音频一起保存进浏览器本地），也可以当场新建属于你的原创角色！",
            spriteIndex: 9,
          },
          {
            speaker: characterName,
            speech:
              "导入完的角色还能随时再导出成标准 `.char` 带回电脑端，全过程只在你的设备本地保存，不会上传服务器哦。",
            spriteIndex: 6,
          },
        ],
        options: ["听起来很棒！那语音和口型怎么开启？", "明白啦，去配一个免费的 AI 对话 Key！"],
        stats: [
          { icon: "heart", label: "好感度", value: 32, max: 100 },
          { icon: "sparkles", label: "同步率", value: 58, max: 100 },
        ],
      };
    }

    if (normalized.includes("API") || normalized.includes("Key") || normalized.includes("自由对话")) {
      return {
        nextStepId: "intro_key_2",
        completed: true,
        segments: [
          {
            speaker: characterName,
            speech:
              "最推荐「硅基流动 SiliconFlow」或者 DeepSeek：点击右上角「AI / 语音配置」填入一个 Key，不仅能立刻解锁 DeepSeek / Qwen 自由对话，还能一键勾选用同一个 Key 驱动 CosyVoice2 实时语音和口型同步呢！",
            spriteIndex: 7,
          },
        ],
        options: ["重新体验互动序章"],
        stats: [
          { icon: "heart", label: "好感度", value: 40, max: 100 },
          { icon: "sparkles", label: "同步率", value: 75, max: 100 },
        ],
      };
    }

    return {
      nextStepId: "intro_explore_1",
      completed: false,
      segments: [
        {
          speaker: characterName,
          speech:
            "观测台支持全屏动态立绘、实时音频音量口型驱动、多分支选项、自动记忆压缩与时间线回溯～就算聊上几百轮，回看历史记录和重温回放也不会丢失任何一句话。",
          spriteIndex: 1,
        },
      ],
      options: ["那我该如何接入自由 AI 与云端配音？", "如果是手机版，还能连回电脑端吗？"],
      stats: [
        { icon: "heart", label: "好感度", value: 30, max: 100 },
        { icon: "sparkles", label: "同步率", value: 55, max: 100 },
      ],
    };
  }

  if (stepId === "intro_explore_1" || stepId === "intro_import_1") {
    const mobileMentioned = normalized.includes("手机") || normalized.includes("电脑");
    return {
      nextStepId: "intro_complete",
      completed: true,
      segments: [
        {
          speaker: characterName,
          speech: mobileMentioned
            ? "当然可以！在手机双模版下，外出时用你填的 API Key 和本地存储离线聊天；回到家或连上组网后，在「AI / 语音配置」里填上电脑端局域网地址，就能秒切电脑端满血本地语音与长期记忆，还能一键把电脑角色缓存到手机里带走～"
            : "只需点右上角「AI / 语音配置」，填入你的 LLM API Key（如硅基流动、DeepSeek、OpenAI 兼容接口）和云端语音 API Key（支持 CosyVoice2 参考音频克隆 / MiniMax / Qwen TTS），点击保存就能直接开口说话啦！",
          spriteIndex: mobileMentioned ? 3 : 9,
        },
        {
          speaker: "NARR",
          speech:
            "序章引导已完成！现在点击右上角「AI / 语音配置」填入 API Key 即可开启自由对话，或点击左侧「角色」切换 / 导入自定义角色。",
          spriteIndex: 6,
          narration: true,
        },
      ],
      options: ["重新体验互动序章"],
      stats: [
        { icon: "heart", label: "好感度", value: 45, max: 100 },
        { icon: "sparkles", label: "同步率", value: 85, max: 100 },
      ],
    };
  }

  return {
    nextStepId: "intro_complete",
    completed: true,
    segments: [
      {
        speaker: characterName,
        speech: `我听见你说：「${normalized.slice(0, 60)}」——我现在已经准备好进入自由对话阶段啦！不过需要先点右上角「AI / 语音配置」填入一个 LLM API Key，才能唤醒完整的星海语言核心哦～`,
        spriteIndex: 4,
      },
    ],
    options: ["重新体验互动序章"],
    stats: [
      { icon: "heart", label: "好感度", value: 45, max: 100 },
      { icon: "sparkles", label: "同步率", value: 85, max: 100 },
    ],
  };
}
