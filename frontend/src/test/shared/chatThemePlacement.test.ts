import { describe, expect, it } from "vitest";

import { resolveChatTheme, type ChatThemeManifest } from "../../shared/theme/chatTheme";

function manifest(tokens: ChatThemeManifest["tokens"]): ChatThemeManifest {
  return { id: "placement-test", name: { en: "Placement" }, schema: 1, tokens };
}

const assetUrl = (rel: string) => `asset://${rel}`;

describe("chat theme dock, motion and tiers", () => {
  it("turns dock and motion into per-element variables, clamped", () => {
    const { style } = resolveChatTheme(
      manifest({
        dialog: { dock: { offsetX: 9999, offsetY: -8 }, motion: { distancePx: 20, durationMs: 300 } },
        topTools: { dock: { anchor: "bottom-left" }, motion: { enter: "none" } },
      }),
      assetUrl,
    ) as { style: Record<string, string> };
    expect(style["--chat-dialog-layout-x"]).toBe("600px");
    expect(style["--chat-dialog-layout-y"]).toBe("-8px");
    expect(style["--chat-dialog-entry-distance"]).toBe("20px");
    expect(style["--chat-dialog-entry-duration"]).toBe("300ms");
    expect(style["--chat-top-tools-anchor"]).toBe("bottom-left");
    expect(style["--chat-top-tools-entry-edge"]).toBe("bottom");
    expect(style["--chat-top-tools-entry-distance"]).toBe("0px");
  });

  it("ignores an unknown anchor", () => {
    const { style } = resolveChatTheme(manifest({ topTools: { dock: { anchor: "nowhere" as never } } }), assetUrl) as {
      style: Record<string, string>;
    };
    expect(style["--chat-top-tools-anchor"]).toBeUndefined();
  });

  it("resolves a tier as only what it changes against the base", () => {
    const resolved = resolveChatTheme(
      manifest({
        dialog: { color: "#ffffff", dock: { offsetX: 4, offsetY: 6 }, heightPx: 118 },
        tiers: { phone: { dialog: { dock: { offsetY: -12 }, heightPx: 140 } } },
      }),
      assetUrl,
    );
    const phone = resolved.tierStyles?.phone as Record<string, string>;
    expect(phone["--chat-dialog-layout-y"]).toBe("-12px");
    // The tier restates only offsetY, so offsetX carries over and is not part of the overlay.
    expect(phone["--chat-dialog-layout-x"]).toBeUndefined();
    expect(phone["--chat-dialog-color"]).toBeUndefined();
    expect(Object.values(phone)).toContain("140px");
    expect(resolved.tierStyles?.compact).toBeUndefined();
  });

  it("turns decoration and the panel skin into variables", () => {
    const { style } = resolveChatTheme(
      manifest({
        dialog: { ctcImage: "ctc.svg", overlayImage: "petals.svg", overlayOpacity: 4 },
        input: { topLine: "linear-gradient(90deg, transparent, #fff)" },
        panel: { background: "rgba(1, 2, 3, 0.9)", color: "#fff", controlRadius: "3px", headerBackground: "#e2687a" },
      }),
      assetUrl,
    ) as { style: Record<string, string> };
    expect(style["--chat-dialog-overlay"]).toBe("on");
    expect(style["--chat-dialog-overlay-image"]).toBe('url("asset://petals.svg")');
    expect(style["--chat-dialog-overlay-image-2"]).toBe("none");
    expect(style["--chat-dialog-overlay-opacity"]).toBe("1");
    expect(style["--chat-ctc"]).toBe("image");
    expect(style["--chat-input-top-line"]).toBe("linear-gradient(90deg, transparent, #fff)");
    expect(style["--chat-panel-background"]).toBe("rgba(1, 2, 3, 0.9)");
    expect(style["--chat-panel-color"]).toBe("#fff");
    expect(style["--chat-panel-control-radius"]).toBe("3px");
    expect(style["--chat-panel-header-background"]).toBe("#e2687a");
    expect(style["--chat-panel-box-shadow"]).toBeUndefined();
    expect(style["--chat-panel-default-color"]).toBeUndefined();
  });

  it("names a text colour for a panel that sets none, without passing it off as the theme's own", () => {
    const { style } = resolveChatTheme(manifest({ panel: { background: "#f4f4f4" } }), assetUrl) as {
      style: Record<string, string>;
    };
    // The export window takes the dialogue's colour when the theme has no panel colour.
    expect(style["--chat-panel-color"]).toBeUndefined();
    expect(style["--chat-panel-default-color"]).toBe("#f7f1f0");
  });
});
