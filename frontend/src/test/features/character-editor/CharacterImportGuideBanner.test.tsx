import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { CharacterImportGuideBanner } from "../../../features/character-editor/CharacterImportGuideBanner";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";

describe("CharacterImportGuideBanner", () => {
  it("guides users to AI Sprite Workshop for single-sprite card and shows bound lorebook summary", () => {
    const onOpenSpriteWorkshop = vi.fn();
    const onDismiss = vi.fn();

    render(
      <I18nProvider language="en">
        <CharacterImportGuideBanner
          guide={{
            characterName: "Seraphina",
            spriteCount: 1,
            lorebook: {
              status: "imported",
              knowledgeId: "Eldoria",
              entryCount: 4,
              savedCount: 4,
              duplicateCount: 0,
              bound: true,
            },
          }}
          onDismiss={onDismiss}
          onOpenSpriteWorkshop={onOpenSpriteWorkshop}
        />
      </I18nProvider>,
    );

    expect(screen.getByRole("status", { name: 'Character card "Seraphina" imported' })).toBeVisible();
    expect(screen.getByText(/Expand additional expressions anytime in AI Sprite Workshop/)).toBeVisible();
    expect(screen.getByText(/Created and bound material "Eldoria" \(4 lorebook entries\)/)).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Expand expressions in AI Sprite Workshop" }));
    expect(onOpenSpriteWorkshop).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("renders skipped lorebook and multi-sprite messaging cleanly", () => {
    render(
      <I18nProvider language="en">
        <CharacterImportGuideBanner
          guide={{
            characterName: "Alice",
            spriteCount: 3,
            lorebook: {
              status: "skipped_unavailable",
              knowledgeId: null,
              entryCount: 6,
              savedCount: 0,
              duplicateCount: 0,
              bound: false,
            },
          }}
          onDismiss={vi.fn()}
          onOpenSpriteWorkshop={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(screen.getByText(/3 sprites were imported/)).toBeVisible();
    expect(screen.getByText(/Found 6 embedded lorebook entries/)).toBeVisible();
  });
});
