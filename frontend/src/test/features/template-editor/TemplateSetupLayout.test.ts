// @vitest-environment node
// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const templateEditorCss: string = readFileSync("src/features/template-editor/TemplateEditorPage.css", "utf8");
const templateSetupLayoutCss: string = readFileSync("src/features/template-editor/TemplateSetupLayout.css", "utf8");

describe("Template editor setup card flex sizing", () => {
  it("prevents workbench main cards from shrinking and overlapping sibling sections", () => {
    expect(templateEditorCss).toMatch(/\.template-workbench__main\s*>\s*\*\s*\{[^}]*flex-shrink:\s*0;/s);
    expect(templateEditorCss).toMatch(/\.template-user-prompt-card\s*\{[^}]*flex:\s*1\s+0\s+auto;/s);
    expect(templateEditorCss).not.toMatch(/\.template-user-prompt-card\s*\{[^}]*flex:\s*1\s+1\s+auto;/s);
  });

  it("sizes behavior-config and output-format cards strictly to their content", () => {
    expect(templateSetupLayoutCss).toContain(".template-user-prompt-card.template-behavior-config-card");
    expect(templateSetupLayoutCss).toContain(".template-user-prompt-card.template-output-format-card");
    expect(templateSetupLayoutCss).toMatch(
      /\.template-user-prompt-card\.template-behavior-config-card[\s\S]*flex:\s*0\s+0\s+auto;[\s\S]*min-height:\s*auto;/,
    );
  });
});
