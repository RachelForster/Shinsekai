import { describe, expect, it } from "vitest";

import {
  buildSurfaceBackground,
  formatColorAlpha,
  hexToHsv,
  hsvToHex,
  parseColorAlpha,
  parseSurfaceBackground,
} from "../../../features/chat-stage/theme/customizer/colorFormat";
import {
  adaptStyleForVirtualViewport,
  buildThemePreviewSvg,
  convertViewportUnits,
  generateThemePreviewSvgFile,
} from "../../../features/chat-stage/theme/customizer/previewViewportStyle";
import { synthesizePreviewChatTheme } from "../../../shared/platform/slices/chatPreviewThemeSynth";

describe("colorFormat", () => {
  it("parses hex, rgb, rgba, and transparent values with alpha normalization", () => {
    expect(parseColorAlpha("#3af")).toEqual({ alpha: 1, hex: "#33aaff", valid: true });
    expect(parseColorAlpha("#11223380")).toEqual({ alpha: 0.5, hex: "#112233", valid: true });
    expect(parseColorAlpha("rgba(255, 102, 170, 0.75)")).toEqual({
      alpha: 0.75,
      hex: "#ff66aa",
      valid: true,
    });
    expect(parseColorAlpha("transparent")).toEqual({ alpha: 0, hex: "#000000", valid: true });
    expect(parseColorAlpha("color-mix(in oklch, red, blue)", "#abcdef")).toEqual({
      alpha: 1,
      hex: "#abcdef",
      valid: false,
    });
    expect(formatColorAlpha("#ff66aa", 1)).toBe("#ff66aa");
    expect(formatColorAlpha("#ff66aa", 0.4)).toBe("rgba(255, 102, 170, 0.4)");
  });

  it("round-trips two-stop linear gradients without breaking commas inside rgba()", () => {
    const gradient = "linear-gradient(135deg, rgba(16, 22, 34, 0.92), rgba(9, 13, 21, 0.86))";
    const parsed = parseSurfaceBackground(gradient);
    expect(parsed.mode).toBe("gradient");
    expect(parsed.angle).toBe(135);
    expect(parsed.start).toBe("rgba(16, 22, 34, 0.92)");
    expect(parsed.end).toBe("rgba(9, 13, 21, 0.86)");
    expect(buildSurfaceBackground(parsed)).toBe(gradient);

    expect(parseSurfaceBackground("color-mix(in oklch, var(--stage-accent) 12%, black)").mode).toBe("custom");
  });

  it("round-trips HSV and hex values cleanly", () => {
    for (const hex of ["#f472b6", "#00f5ff", "#f3cf57", "#181d29", "#ffffff", "#000000"]) {
      const hsv = hexToHsv(hex);
      expect(hsvToHex(hsv.h, hsv.s, hsv.v)).toBe(hex);
    }
  });
});

describe("synthesizePreviewChatTheme", () => {
  it("synthesizes Hoshina observatory and cyber schemes cleanly while preserving assets on refine", () => {
    const fresh = synthesizePreviewChatTheme({
      mode: "fresh",
      prompt: "Hoshina starlight observatory frosted dialog",
    });
    expect(fresh.manifest.id).toBe("ai-hoshina-observatory");
    expect(fresh.manifest.tokens.global?.themeColor).toBe("#f472b6");
    expect(fresh.manifest.tokens.name?.decoration).toBe("line-dots");
    expect("logs" in fresh.manifest.tokens).toBe(false);

    const refined = synthesizePreviewChatTheme({
      currentManifest: {
        schema: 1,
        id: "user-custom",
        name: { en: "User Custom" },
        preview: "preview.png",
        tokens: {
          dialog: { backgroundImage: "assets/frame-dialog.svg" },
        },
      },
      mode: "refine",
      prompt: "cyber neon pill terminal",
    });
    expect(refined.manifest.id).toBe("user-custom");
    expect(refined.manifest.preview).toBe("preview.png");
    expect(refined.manifest.tokens.dialog?.backgroundImage).toBe("assets/frame-dialog.svg");
    expect(refined.manifest.tokens.input?.layout).toBe("pill");
  });
});

describe("previewViewportStyle", () => {
  it("converts vw/svh viewport units and generates a safe SVG preview file", async () => {
    expect(convertViewportUnits("min(86vw, 980px)", 1280, 720)).toBe("min(1100.8px, 980px)");
    expect(convertViewportUnits("clamp(84px, 20svh, 180px)", 1280, 720)).toBe("clamp(84px, 144px, 180px)");

    const adapted = adaptStyleForVirtualViewport(
      { "--chat-dialog-width": "min(50vw, 980px)", "--chat-theme-color": "#ff66aa" },
      1280,
      720,
    );
    expect(adapted["--chat-dialog-width"]).toBe("min(640px, 980px)");
    expect(adapted["--chat-theme-color"]).toBe("#ff66aa");

    const manifest = {
      schema: 1 as const,
      id: "demo",
      name: { en: "Demo <Theme>" },
      tokens: { global: { themeColor: "#00f5ff" }, dialog: { chrome: "none" as const } },
    };
    const svg = buildThemePreviewSvg(manifest, "Demo <Theme>");
    expect(svg).toContain("Demo &lt;Theme&gt;");
    expect(svg).toContain("#00f5ff");

    const file = generateThemePreviewSvgFile(manifest, "Demo <Theme>");
    expect(file.name).toBe("preview.svg");
    expect(file.type).toBe("image/svg+xml");
    expect(file.size).toBeGreaterThan(0);
  });
});
