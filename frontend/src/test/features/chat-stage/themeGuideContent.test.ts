import { describe, expect, it } from "vitest";

import { themeGuideSections } from "../../../features/chat-stage/theme/customizer/themeGuideContent";
import { translateMessage } from "../../../shared/i18n/I18nProvider";
import type { FrontendLanguage } from "../../../shared/i18n";

describe("theme development guide", () => {
  it.each<FrontendLanguage>(["zh_CN", "en", "ja"])("resolves every paragraph from the %s catalogue", (language) => {
    const sections = themeGuideSections((key) => translateMessage(language, key));

    expect(sections).toHaveLength(16);
    for (const section of sections) {
      const texts = [section.title, section.intro ?? "", ...section.items];
      for (const text of texts) {
        expect(text).not.toMatch(/^chat\.theme\.guide\./);
      }
      expect(section.title.length).toBeGreaterThan(0);
    }
    expect(sections.flatMap((section) => section.items)).toHaveLength(66);
  });
});
