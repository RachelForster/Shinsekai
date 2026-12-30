// @vitest-environment node
// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const toolsPageCss: string = readFileSync("src/features/tools/ToolsPage.css", "utf8");

/** The rules inside a media query, up to its own closing brace. */
function mediaBlock(query: string): string {
  return toolsPageCss.split(`@media (${query}) {\n`)[1]?.split("\n}")[0] ?? "";
}

describe("tools page styles", () => {
  it("puts the sprite gallery below the form where three columns do not fit beside the sidebar", () => {
    const narrow = mediaBlock("max-width: 1080px");

    expect(narrow).toMatch(/\.tools-grid--three \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
    expect(narrow).toMatch(/\.tools-grid--three > \.tool-gallery \{\s*grid-column: 1 \/ -1;/);
    // The one column for smaller windows comes later in the file, so it still wins there.
    expect(toolsPageCss.indexOf("max-width: 860px")).toBeGreaterThan(toolsPageCss.indexOf("max-width: 1080px"));
  });
});
