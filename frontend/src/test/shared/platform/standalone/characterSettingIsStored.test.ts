import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { sampleConfig } from "../../../../shared/platform/sampleData";
import { createStandalonePlatform } from "../../../../shared/platform/standalone";
import { clearAllStandaloneStorage, setKvConfig } from "../../../../shared/platform/standalone/storage/indexedDbStore";

const adapter = vi.hoisted(() => ({ complete: vi.fn() }));

vi.mock("../../../../shared/platform/standalone/ai/adapters/registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../shared/platform/standalone/ai/adapters/registry")>()),
  resolveLlmAdapter: () => adapter,
}));

beforeEach(async () => {
  await clearAllStandaloneStorage();
  await setKvConfig("app_config", {
    ...structuredClone(sampleConfig),
    api_config: { ...structuredClone(sampleConfig.api_config), llm_api_key: { Test: "test" }, llm_provider: "Test" },
    characters: [{ ...structuredClone(sampleConfig.characters[0]), character_setting: "Old text.", name: "Mika" }],
  });
});

afterEach(clearAllStandaloneStorage);

const storedSettings = async () =>
  (await createStandalonePlatform({ target: "toy" }).characters.list()).map((item) => item.character_setting);

it("keeps the persona that the assistant wrote when the app is started again", async () => {
  adapter.complete.mockResolvedValue({ content: "Written by the assistant." });
  const { characters } = createStandalonePlatform({ target: "toy" });
  const { characterSetting } = await characters.generateSetting({ name: "Mika", setting: "Old text." });
  expect(characterSetting).toBe("Written by the assistant.");
  expect(await storedSettings()).toContain("Written by the assistant.");
});

it("stores nothing for a character that is not saved yet", async () => {
  adapter.complete.mockResolvedValue({ content: "Written by the assistant." });
  await createStandalonePlatform({ target: "toy" }).characters.generateSetting({ name: "Sora", setting: "" });
  expect(await storedSettings()).not.toContain("Written by the assistant.");
});
