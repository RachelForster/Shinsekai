// @vitest-environment node
// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const agentCss: string = readFileSync("src/features/agent/agent.css", "utf8");

describe("assistant styles", () => {
  it("saves height for the answer on a phone on its side or in half a screen, and only there", () => {
    const query = "@media (max-height: 420px), (max-height: 500px) and (orientation: landscape) {\n";
    const low = agentCss.split(query)[1]?.split("\n}")[0] ?? "";

    expect(low).toMatch(/\.agent-panel__toolbar p \{\s*display: none;/);
    // The text and its buttons share one row.
    expect(low).toMatch(/\.agent-composer \{\s*display: grid;\s*grid-template-columns: minmax\(0, 1fr\) auto;/);
    expect(low).toMatch(/\.agent-composer > textarea \{\s*grid-column: 1;/);
    expect(low).toMatch(/\.agent-composer > \.agent-composer__footer \{\s*grid-column: 2;/);
    // It comes after the narrow layout, which a phone on its side can match too.
    expect(agentCss.indexOf("max-height: 500px")).toBeGreaterThan(agentCss.indexOf("max-width: 640px"));
  });
});
