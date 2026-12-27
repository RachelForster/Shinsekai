// @vitest-environment node
// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const desktopAdaptCss: string = readFileSync("src/app/shell/desktop-adapt.css", "utf8");

describe("section header styles", () => {
  it("moves the buttons below a long description, and lets the description wrap", () => {
    const headerBlock = desktopAdaptCss.split("  .app-shell .section__header {")[1]?.split("}")[0] ?? "";
    const textBlock = desktopAdaptCss.split("  .app-shell .section__header > :first-child {")[1]?.split("}")[0] ?? "";

    expect(headerBlock).toContain("flex-wrap: wrap;");
    expect(textBlock).toContain("flex: 1 1 auto;");
    expect(textBlock).toContain("min-width: 0;");
  });
});
