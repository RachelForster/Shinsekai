// @vitest-environment node
// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const autoSaveCss: string = readFileSync("src/shared/ui/AutoSaveStatus.css", "utf8");

describe("identity field styles", () => {
  it("never makes a name field wider than the column it is in", () => {
    const inputBlock = autoSaveCss.split(".identity-field-group > .input {")[1]?.split("}")[0] ?? "";

    expect(inputBlock).toContain("min-width: min(100%, 160px);");
  });
});
