import type { MessageKey } from "../../../../shared/i18n";

/**
 * The theme development guide shown from the customizer page. Its text lives in the chat message
 * catalogue (`chat.theme.guide.sNN.*`, messages/<locale>/chatThemeGuide.ts); this is only its layout:
 * per section, whether it has an intro paragraph and how many list items follow.
 */
export interface ThemeGuideSection {
  title: string;
  intro?: string;
  items: string[];
}

const GUIDE_LAYOUT: ReadonlyArray<{ intro: boolean; items: number }> = [
  { intro: true, items: 0 },
  { intro: true, items: 3 },
  { intro: true, items: 6 },
  { intro: true, items: 3 },
  { intro: true, items: 0 },
  { intro: false, items: 5 },
  { intro: false, items: 5 },
  { intro: false, items: 4 },
  { intro: false, items: 6 },
  { intro: false, items: 4 },
  { intro: false, items: 5 },
  { intro: false, items: 4 },
  { intro: false, items: 3 },
  { intro: false, items: 7 },
  { intro: true, items: 6 },
  { intro: false, items: 5 },
];

export function themeGuideSections(t: (key: MessageKey) => string): ThemeGuideSection[] {
  return GUIDE_LAYOUT.map((section, index) => {
    const prefix = `chat.theme.guide.s${String(index + 1).padStart(2, "0")}`;
    return {
      title: t(`${prefix}.title` as MessageKey),
      intro: section.intro ? t(`${prefix}.intro` as MessageKey) : undefined,
      items: Array.from({ length: section.items }, (_, item) => t(`${prefix}.item${item + 1}` as MessageKey)),
    };
  });
}
