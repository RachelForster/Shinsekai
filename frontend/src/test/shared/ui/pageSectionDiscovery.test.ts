import { describe, expect, it } from "vitest";

import { API_SETTINGS_SECTIONS } from "../../../features/api-settings/apiSections";
import { BACKGROUND_MANAGER_SECTIONS } from "../../../features/background-manager/backgroundSections";
import { CHARACTER_EDITOR_SECTIONS } from "../../../features/character-editor/characterSections";
import { EFFECT_MANAGER_SECTIONS } from "../../../features/effect-manager/effectSections";
import { SYSTEM_SETTINGS_SECTIONS } from "../../../features/system-settings/systemSections";
import {
  TEMPLATE_EDITOR_SECTION_MAP,
  TEMPLATE_EDITOR_SECTIONS,
} from "../../../features/template-editor/templateSections";
import { collectPageSections, definePageSection, definePageSections } from "../../../shared/ui";

const Dummy = () => null;

describe("collectPageSections", () => {
  it("collects single and multi-section exports, skips helper modules, and sorts by (order, id)", () => {
    const sections = collectPageSections({
      "./sections/Helper.tsx": { helperValue: 42 },
      "./sections/Second.tsx": {
        pageSection: definePageSection({ Component: Dummy, id: "beta", order: 20 }),
      },
      "./sections/Bundle.tsx": {
        pageSections: definePageSections([
          { Component: Dummy, id: "gamma", order: 20 },
          { Component: Dummy, id: "alpha", order: 10 },
        ]),
      },
    });

    expect(sections.map((section) => section.id)).toEqual(["alpha", "beta", "gamma"]);
  });

  it("rejects duplicate section IDs and malformed exports", () => {
    expect(() =>
      collectPageSections({
        "./sections/A.tsx": { pageSection: definePageSection({ Component: Dummy, id: "dup", order: 10 }) },
        "./sections/B.tsx": { pageSection: definePageSection({ Component: Dummy, id: "dup", order: 20 }) },
      }),
    ).toThrow(/Duplicate page section id "dup"/);

    expect(() =>
      collectPageSections({
        "./sections/BrokenSingle.tsx": { pageSection: { id: "", order: 10 } },
      }),
    ).toThrow(/Invalid pageSection export/);

    expect(() =>
      collectPageSections({
        "./sections/BrokenMulti.tsx": { pageSections: "not-an-array" },
      }),
    ).toThrow(/Invalid pageSections export/);
  });

  it("discovers all built-in page sections across all 6 feature pages in deterministic order", () => {
    expect(API_SETTINGS_SECTIONS.map((s) => s.id)).toEqual([
      "api-language",
      "api-llm",
      "api-tts",
      "api-vision",
      "api-perception",
      "api-memory",
      "api-knowledge",
      "api-t2i",
      "api-asr",
      "api-assistants",
      "api-links",
    ]);
    expect(BACKGROUND_MANAGER_SECTIONS.map((s) => s.id)).toEqual([
      "background-info",
      "background-images",
      "background-bgm",
      "background-knowledge",
    ]);
    expect(CHARACTER_EDITOR_SECTIONS.map((s) => s.id)).toEqual([
      "character-basic",
      "character-personality",
      "character-voice",
      "character-voice-references",
      "character-model-state",
      "character-sprites",
      "character-memory",
      "character-relations",
    ]);
    expect(EFFECT_MANAGER_SECTIONS.map((s) => s.id)).toEqual([
      "effect-info",
      "effect-images",
      "effect-ambient",
      "effect-audio",
    ]);
    expect(SYSTEM_SETTINGS_SECTIONS.map((s) => s.id)).toContain("system-runtime");
    expect(SYSTEM_SETTINGS_SECTIONS.map((s) => s.id)).toContain("system-chat-theme");
    expect(SYSTEM_SETTINGS_SECTIONS.map((s) => s.id)).toContain("system-agent-folders");
    expect(TEMPLATE_EDITOR_SECTIONS.filter((s) => s.slot === "main").map((s) => s.id)).toEqual([
      "behavior-config",
      "characters",
      "preset-prompts",
      "system-prompt",
      "output-format",
      "user-prompt",
    ]);
    expect(TEMPLATE_EDITOR_SECTIONS.filter((s) => s.slot === "sidebar").map((s) => s.id)).toEqual(["stage", "runtime"]);
    expect(TEMPLATE_EDITOR_SECTION_MAP.size).toBe(TEMPLATE_EDITOR_SECTIONS.length);
  });
});
