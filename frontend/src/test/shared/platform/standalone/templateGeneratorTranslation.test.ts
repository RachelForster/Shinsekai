import { describe, expect, it } from "vitest";

import { sampleConfig } from "../../../../shared/platform/sampleData";
import type { Character } from "../../../../shared/platform/slices/characterTypes";
import { generateStandaloneDialogSystemTemplate } from "../../../../shared/platform/standalone/ai/templateGenerator";

function makeCharacter(overrides: Partial<Character> & { name: string }): Character {
  return {
    ...structuredClone(sampleConfig.characters[0]),
    character_brief: "",
    relation_graph: undefined,
    sprite_groups: [],
    default_sprite_group: undefined,
    fallback_to_default_group: true,
    sprites: [{ path: `/sprites/${overrides.name}-01.png`, group: "默认" }],
    emotion_tags: "1:微笑、温柔",
    ...overrides,
  };
}

describe("standalone template mandatory translation rules", () => {
  it("enforces mandatory translation rules only for explicit cross-language voiceLanguage", () => {
    const jaChar = makeCharacter({ name: "七海", prompt_lang: "ja", prompt_text: "おはよう" });
    const explicitRes = generateStandaloneDialogSystemTemplate({
      input: {
        name: "explicit-ja",
        characters: ["七海"],
        backgroundName: "",
        scenario: "测试",
        useTranslation: true,
        voiceLanguage: "ja",
      },
      characters: [jaChar],
      backgrounds: [],
      systemConfig: { ui_language: "zh_CN", voice_language: "ja" },
    });
    expect(explicitRes.system).toContain("翻译字段（强制必填）");
    expect(explicitRes.system).toContain(
      "每条包含角色台词的 JSON 项都必须填写非空的 translate（日语译文），绝对不可省略。",
    );

    const autoRes = generateStandaloneDialogSystemTemplate({
      input: {
        name: "auto-ja",
        characters: ["七海"],
        backgroundName: "",
        scenario: "测试",
        useTranslation: true,
        voiceLanguage: "auto",
      },
      characters: [jaChar],
      backgrounds: [],
      systemConfig: { ui_language: "zh_CN", voice_language: "auto" },
    });
    expect(autoRes.system).toContain("日语译文");
    expect(autoRes.system).not.toContain("绝对不可省略");

    const sameLangRes = generateStandaloneDialogSystemTemplate({
      input: {
        name: "same-zh",
        characters: ["七海"],
        backgroundName: "",
        scenario: "测试",
        useTranslation: true,
        voiceLanguage: "zh",
      },
      characters: [jaChar],
      backgrounds: [],
      systemConfig: { ui_language: "zh_CN", voice_language: "zh" },
    });
    expect(sameLangRes.system).not.toContain('"translate"');
  });
});
