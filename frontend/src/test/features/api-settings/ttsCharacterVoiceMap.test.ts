import { describe, expect, it } from "vitest";

import {
  buildCharacterVoiceOptions,
  parseCharacterVoiceEntries,
  serializeCharacterVoiceEntries,
  splitCharacterVoiceMapSchema,
  validateCharacterVoiceRows,
} from "../../../features/api-settings/ttsCharacterVoiceMap";
import type { Character } from "../../../shared/platform/types";
import { SELF_PERSONA_ID } from "../../../shared/playerCharacterOptions";
import { sampleConfig } from "../../../shared/platform/sampleData";

function makeCharacter(overrides: Partial<Character>): Character {
  return {
    ...structuredClone(sampleConfig.characters[0]),
    ...overrides,
  };
}

describe("ttsCharacterVoiceMap", () => {
  it("parses JSON strings, objects, Name=ID lines, colons inside voice IDs, and deduplicates", () => {
    expect(parseCharacterVoiceEntries("")).toEqual([]);
    expect(parseCharacterVoiceEntries(null)).toEqual([]);

    expect(
      parseCharacterVoiceEntries(
        '{"星奈": "FunAudioLLM/CosyVoice2-0.5B:claire", "Nanami": "speech:alice", "": "ignored"}',
      ),
    ).toEqual([
      { character: "星奈", voiceId: "FunAudioLLM/CosyVoice2-0.5B:claire" },
      { character: "Nanami", voiceId: "speech:alice" },
    ]);

    expect(
      parseCharacterVoiceEntries({
        Nanami: "voice-1",
        ZeroVoice: "   ",
      }),
    ).toEqual([{ character: "Nanami", voiceId: "voice-1" }]);

    expect(
      parseCharacterVoiceEntries("星奈=FunAudioLLM/CosyVoice2-0.5B:claire\nNanami:ref-2;Airi=ref-1,Nanami=ref-latest"),
    ).toEqual([
      { character: "星奈", voiceId: "FunAudioLLM/CosyVoice2-0.5B:claire" },
      { character: "Nanami", voiceId: "ref-latest" },
      { character: "Airi", voiceId: "ref-1" },
    ]);
  });

  it("serializes standard entries as Name=VoiceID lines and falls back to JSON when escaping is needed", () => {
    expect(serializeCharacterVoiceEntries([])).toBe("");
    expect(serializeCharacterVoiceEntries([{ character: "  ", voiceId: "v1" }])).toBe("");

    const serializedLines = serializeCharacterVoiceEntries([
      { character: " 星奈 ", voiceId: " FunAudioLLM/CosyVoice2-0.5B:claire " },
      { character: "Nanami", voiceId: "fish-ref-123" },
    ]);
    expect(serializedLines).toBe("星奈=FunAudioLLM/CosyVoice2-0.5B:claire\nNanami=fish-ref-123");
    expect(parseCharacterVoiceEntries(serializedLines)).toEqual([
      { character: "星奈", voiceId: "FunAudioLLM/CosyVoice2-0.5B:claire" },
      { character: "Nanami", voiceId: "fish-ref-123" },
    ]);

    const serializedJson = serializeCharacterVoiceEntries([
      { character: "Alice, Bob", voiceId: "voice=1" },
      { character: "Mika", voiceId: "a;b" },
    ]);
    expect(serializedJson.startsWith("{")).toBe(true);
    expect(parseCharacterVoiceEntries(serializedJson)).toEqual([
      { character: "Alice, Bob", voiceId: "voice=1" },
      { character: "Mika", voiceId: "a;b" },
    ]);
  });

  it("splits voice map schema fields out of regular adapter fields", () => {
    const schema = sampleConfig.adapter_catalog?.tts.find((item) => item.value === "fish-audio-cloud")?.schema ?? {};
    const { regularSchema, voiceMapFields } = splitCharacterVoiceMapSchema(schema);

    expect(Object.keys(regularSchema)).not.toContain("character_reference_ids");
    expect(voiceMapFields.map((item) => item.key)).toEqual(["character_reference_ids"]);
  });

  it("builds deduplicated character options placing AI characters before the user persona", () => {
    const options = buildCharacterVoiceOptions([
      makeCharacter({ display_name: "Player", id: SELF_PERSONA_ID, is_builtin: true, name: "自设", undeletable: true }),
      makeCharacter({ id: "char-1", name: "Nanami" }),
      makeCharacter({ id: "char-2", name: "Nanami" }),
      makeCharacter({ id: "char-3", name: "星奈" }),
    ]);

    expect(options).toEqual([
      { label: "Nanami", value: "Nanami" },
      { label: "星奈", value: "星奈" },
      { label: "Player", value: "自设" },
    ]);
  });

  it("validates blank, incomplete, duplicate, and valid rows", () => {
    expect(
      validateCharacterVoiceRows([
        { character: "", customCharacter: false, id: "1", voiceId: "" },
        { character: "  ", customCharacter: true, id: "2", voiceId: "  " },
      ]),
    ).toEqual({
      entries: [],
      error: null,
      invalidRowIds: new Set(),
    });

    const incomplete = validateCharacterVoiceRows([
      { character: "Nanami", customCharacter: false, id: "r1", voiceId: "" },
      { character: "", customCharacter: false, id: "r2", voiceId: "voice-2" },
    ]);
    expect(incomplete.error).toBe("incomplete");
    expect(incomplete.invalidRowIds).toEqual(new Set(["r1", "r2"]));

    const duplicate = validateCharacterVoiceRows([
      { character: "Nanami", customCharacter: false, id: "r1", voiceId: "v1" },
      { character: "nanami", customCharacter: false, id: "r2", voiceId: "v2" },
    ]);
    expect(duplicate.error).toBe("duplicate");
    expect(duplicate.invalidRowIds).toEqual(new Set(["r1", "r2"]));

    const valid = validateCharacterVoiceRows([
      { character: "Nanami", customCharacter: false, id: "r1", voiceId: "v1" },
      { character: "", customCharacter: false, id: "r2", voiceId: "" },
      { character: "星奈", customCharacter: false, id: "r3", voiceId: "v2" },
    ]);
    expect(valid.error).toBeNull();
    expect(valid.entries).toEqual([
      { character: "Nanami", voiceId: "v1" },
      { character: "星奈", voiceId: "v2" },
    ]);
  });
});
