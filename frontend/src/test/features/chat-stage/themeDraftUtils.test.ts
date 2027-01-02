import { describe, expect, it } from "vitest";

import {
  computeModifiedSections,
  restoreSectionFromOriginal,
  sanitizeManifestForSave,
} from "../../../features/chat-stage/theme/customizer/themeDraftUtils";
import type { ChatThemeManifest } from "../../../shared/theme/chatTheme";

function manifest(tokens: ChatThemeManifest["tokens"]): ChatThemeManifest {
  return { id: "tiers-test", name: { en: "Tiers" }, schema: 1, tokens };
}

describe("theme draft tiers and panel", () => {
  it("keeps tier overrides and the panel block when saving, cleaning them like the base blocks", () => {
    const saved = sanitizeManifestForSave(
      manifest({
        dialog: { color: "#fff" },
        panel: { background: "#101018", color: "" },
        tiers: {
          compact: { dialog: { color: "" } },
          phone: { dialog: { heightPx: 140, color: "" }, input: { layout: "pill" }, panel: { borderRadius: "8px" } },
        },
      }),
    );

    expect(saved.tokens.panel).toEqual({ background: "#101018" });
    // A tier left with nothing after cleaning is dropped.
    expect(saved.tokens.tiers).toEqual({
      phone: { dialog: { heightPx: 140 }, input: { layout: "pill" }, panel: { borderRadius: "8px" } },
    });
  });

  it("marks a section changed when only a tier's value for it changed", () => {
    const original = manifest({ dialog: { color: "#fff" } });
    const draft = manifest({ dialog: { color: "#fff" }, tiers: { phone: { dialog: { heightPx: 140 } } } });

    const changed = computeModifiedSections(draft, original);

    expect(changed.has("dialog")).toBe(true);
    expect(changed.has("input")).toBe(false);
    expect(computeModifiedSections(original, original).size).toBe(0);
  });

  it("marks the panel section changed", () => {
    const changed = computeModifiedSections(manifest({ panel: { color: "#eee" } }), manifest({}));
    expect([...changed]).toEqual(["panel"]);
  });

  it("resetting a section also puts every tier's value for it back, leaving the tiers' other blocks", () => {
    const original = manifest({
      dialog: { color: "#fff" },
      tiers: { compact: { dialog: { heightPx: 120 } } },
    });
    const draft = manifest({
      dialog: { color: "#000" },
      tiers: {
        compact: { dialog: { heightPx: 150 } },
        phone: { dialog: { heightPx: 140 }, input: { layout: "pill" } },
      },
    });

    const restored = restoreSectionFromOriginal(draft, original, "dialog");

    expect(restored.tokens.dialog).toEqual({ color: "#fff" });
    expect(restored.tokens.tiers).toEqual({
      compact: { dialog: { heightPx: 120 } },
      phone: { input: { layout: "pill" } },
    });
    expect(computeModifiedSections(restored, original).has("dialog")).toBe(false);
  });

  it("drops the tiers entirely once the reset leaves none", () => {
    const restored = restoreSectionFromOriginal(
      manifest({ tiers: { phone: { status: { textSizePx: 12 } } } }),
      manifest({}),
      "status",
    );
    expect(restored.tokens.tiers).toBeUndefined();
  });
});
