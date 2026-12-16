// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setActiveFrontendLanguage } from "../../../../shared/i18n/runtimeLanguage";

import type { Character } from "../../../../shared/platform/slices/characterTypes";
import type { Background, TemplateLaunchSession } from "../../../../shared/platform/slices/workspaceTypes";
import {
  BUNDLED_STARTER_CHAR_PACKAGE_URL,
  BUNDLED_STARTER_SPRITE_URL,
  STARTER_CHARACTER_NAME,
  STARTER_HOSHINA_PORTRAIT_CROP,
  STARTER_REF_AUDIO_PROMPT_LANG,
  STARTER_REF_AUDIO_PROMPT_TEXT,
  advancePrologueStep,
  createInitialPrologueState,
  createStarterCharacter,
  loadBundledPresets,
  resolveBundledStarterAssetUrl,
  upgradeStarterPresetsInPlace,
} from "../../../../shared/platform/standalone/packages/presetLoader";
import {
  BUNDLED_STARTER_BG_PACKAGE_URL,
  createStarterBackground,
  replaceLegacyStarterBackground,
  retargetLegacyBackgroundSelection,
} from "../../../../shared/platform/standalone/packages/starterScenes";
import { clearAllStandaloneStorage } from "../../../../shared/platform/standalone/storage/indexedDbStore";
import {
  getVfsBlobAsync,
  resetVfsRegistryForTests,
} from "../../../../shared/platform/standalone/storage/vfsBlobRegistry";

function stubBundledArchives() {
  const charBytes = new Uint8Array(readFileSync("../assets/starter/hoshina/hoshina.char"));
  const bgBytes = new Uint8Array(readFileSync("../assets/starter/hoshina/scenes.bg"));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const data = String(input).endsWith("scenes.bg") ? bgBytes : charBytes;
      return new Response(data, { status: 200 });
    }),
  );
}

const legacyObservatory: Background = {
  name: "Starlight Observatory",
  sprite_prefix: "starter_observatory",
  sprites: [{ path: "vfs://backgrounds/starter_observatory/observatory_bg.webp" }],
  bg_tags: "Scene 1: observatory\n",
  bgm_list: [],
  bgm_tags: "",
};

describe("bundled starter Hoshina & scenes presetLoader", () => {
  beforeEach(async () => {
    setActiveFrontendLanguage("zh_CN");
    resetVfsRegistryForTests();
    await clearAllStandaloneStorage();
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    setActiveFrontendLanguage("zh_CN");
  });

  it("imports real bundled hoshina.char and scenes.bg archives into VFS with 10 sprites and denoised ref voice", async () => {
    stubBundledArchives();

    const presets = await loadBundledPresets([]);
    expect(presets.characters).toHaveLength(1);
    const hoshina = presets.characters[0];
    expect(hoshina.name).toBe("Hoshina");
    expect(hoshina.sprite_prefix).toBe("starter_hoshina");
    expect(hoshina.color).toBe("#f472b6");
    expect(hoshina.portrait_crop).toEqual(STARTER_HOSHINA_PORTRAIT_CROP);
    expect(hoshina.sprites).toHaveLength(10);
    for (const sprite of hoshina.sprites) {
      expect(sprite.path).toMatch(/^vfs:\/\/characters\/starter_hoshina\/sprites\/hoshina_\d{2}_[a-z]+\.webp$/);
      expect(sprite.group).toBe("Casual");
      expect(await getVfsBlobAsync(sprite.path)).toBeDefined();
    }
    expect(hoshina.refer_audio_path).toBe("vfs://characters/starter_hoshina/models/hoshina_ref.wav");
    expect(await getVfsBlobAsync(hoshina.refer_audio_path!)).toBeDefined();
    expect(hoshina.prompt_text).toBe(STARTER_REF_AUDIO_PROMPT_TEXT);
    expect(hoshina.prompt_lang).toBe(STARTER_REF_AUDIO_PROMPT_LANG);
    expect(hoshina.character_setting).toContain("twin half-buns");
    expect(hoshina.emotion_tags.split("\n").filter(Boolean)).toHaveLength(10);

    expect(presets.backgrounds).toHaveLength(1);
    const scenes = presets.backgrounds[0];
    expect(scenes.name).toBe("默认背景");
    expect(scenes.sprite_prefix).toBe("starter_scenes");
    expect(scenes.sprites).toHaveLength(9);
    expect(scenes.sprites[0].path).toBe("vfs://backgrounds/starter_scenes/aurora-lake.webp");
    for (const sprite of scenes.sprites) {
      expect(await getVfsBlobAsync(sprite.path)).toBeDefined();
    }
    expect(scenes.bg_tags.split("\n").filter(Boolean)).toHaveLength(9);
  });

  it("builds English fallback starter metadata cleanly when archive fetch is unavailable", () => {
    expect(BUNDLED_STARTER_CHAR_PACKAGE_URL).toContain("hoshina.char");
    expect(BUNDLED_STARTER_BG_PACKAGE_URL).toContain("scenes.bg");

    const hoshina = createStarterCharacter();
    expect(hoshina.name).toBe(STARTER_CHARACTER_NAME);
    expect(hoshina.sprite_prefix).toBe("starter_hoshina");
    expect(hoshina.sprites[0].path).toBe(BUNDLED_STARTER_SPRITE_URL);
    expect(hoshina.prompt_text).toBe(STARTER_REF_AUDIO_PROMPT_TEXT);
    expect(hoshina.prompt_lang).toBe("zh");

    const bg = createStarterBackground();
    expect(bg.name).toBe("默认背景");
    expect(bg.sprite_prefix).toBe("starter_scenes");
    expect(bg.sprites).toEqual([]);
  });

  it("localizes starter scene name and tags via synced session template catalog", async () => {
    stubBundledArchives();
    setActiveFrontendLanguage("en");
    const enScenes = (await loadBundledPresets([])).backgrounds[0];
    expect(enScenes.name).toBe("Default Scenes");
    expect(enScenes.bg_tags).toContain("Scene 1: Aurora lake");
    expect(enScenes.bg_tags.split("\n").filter(Boolean)).toHaveLength(9);

    setActiveFrontendLanguage("ja");
    const jaScenes = (await loadBundledPresets([])).backgrounds[0];
    expect(jaScenes.name).toBe("デフォルト背景");
    expect(jaScenes.bg_tags).toContain("シーン 1：オーロラの湖畔");
    expect(jaScenes.bg_tags.split("\n").filter(Boolean)).toHaveLength(9);
  });

  it("swaps the untouched legacy observatory for the scenes in place, once", async () => {
    stubBundledArchives();
    const custom: Background = { ...legacyObservatory, name: "My room", sprite_prefix: "room" };
    const backgrounds = [{ ...legacyObservatory }, custom];

    expect(await replaceLegacyStarterBackground(backgrounds)).toBe(true);
    expect(backgrounds.map((b) => b.sprite_prefix)).toEqual(["starter_scenes", "room"]);
    expect(backgrounds[0].sprites).toHaveLength(9);
    expect(await replaceLegacyStarterBackground(backgrounds)).toBe(false);

    const launch = { background: "Starlight Observatory" } as TemplateLaunchSession;
    expect(retargetLegacyBackgroundSelection(launch)).toBe(true);
    expect(launch.background).toBe("默认背景");
    expect(retargetLegacyBackgroundSelection({ background: "My room" } as TemplateLaunchSession)).toBe(false);
  });

  it("keeps the legacy observatory when the user changed it or the archive is unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
    const untouched = [{ ...legacyObservatory }];
    expect(await replaceLegacyStarterBackground(untouched)).toBe(false);
    expect(untouched).toEqual([legacyObservatory]);

    stubBundledArchives();
    const renamed = [{ ...legacyObservatory, name: "My observatory" }];
    expect(await replaceLegacyStarterBackground(renamed)).toBe(false);
    expect(renamed[0].name).toBe("My observatory");
  });

  it("repairs stale non-VFS starter sprites while preserving custom VFS assets and user characters", () => {
    const legacyHoshina: Character = {
      ...createStarterCharacter(),
      color: "#7dd3fc",
      portrait_crop: undefined,
      refer_audio_path: "vfs://characters/starter_hoshina/models/custom_ref.wav",
      sprites: [
        { path: "/assets/present_example.png", group: "Casual", voice_text: "Welcome" },
        { path: "vfs://characters/starter_hoshina/sprites/custom.webp", group: "Casual" },
      ],
    };
    const customChar: Character = {
      ...createStarterCharacter(),
      name: "Custom Traveler",
      color: "#38bdf8",
      sprite_prefix: "custom_companion",
      sprites: [{ path: "vfs://characters/custom/1.png", group: "Casual" }],
    };
    const legacyBg: Background = createStarterBackground();

    expect(upgradeStarterPresetsInPlace([legacyHoshina, customChar], [legacyBg])).toBe(true);
    expect(legacyHoshina.sprites[0].path).toBe(BUNDLED_STARTER_SPRITE_URL);
    expect(legacyHoshina.sprites[0].voice_text).toBe("Welcome");
    expect(legacyHoshina.sprites[1].path).toBe("vfs://characters/starter_hoshina/sprites/custom.webp");
    expect(legacyHoshina.refer_audio_path).toBe("vfs://characters/starter_hoshina/models/custom_ref.wav");
    expect(legacyHoshina.color).toBe("#f472b6");
    expect(upgradeStarterPresetsInPlace([legacyHoshina, customChar], [legacyBg])).toBe(false);

    // Custom character untouched
    expect(customChar.name).toBe("Custom Traveler");
    expect(customChar.color).toBe("#38bdf8");
  });

  it("resolves legacy starter preview asset URLs while ignoring unrelated assets", () => {
    expect(resolveBundledStarterAssetUrl("/assets/present_example.png")).toBe(BUNDLED_STARTER_SPRITE_URL);
    expect(resolveBundledStarterAssetUrl("./web-assets/hoshina_01_greeting-Ab12Cd34.webp")).toBe(
      BUNDLED_STARTER_SPRITE_URL,
    );
    expect(resolveBundledStarterAssetUrl("./web-assets/shinsekai-github-banner-1234.png")).toBeNull();
    expect(resolveBundledStarterAssetUrl("vfs://characters/custom/sprite.png")).toBeNull();
    expect(resolveBundledStarterAssetUrl("blob:http://localhost/123")).toBeNull();
  });

  it("loads non-VFS audio URLs via getVfsBlobAsync and returns undefined for missing vfs paths", async () => {
    const wavBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46]);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: () => "audio/wav" },
      blob: async () => new Blob([wavBytes], { type: "audio/wav" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const blob = await getVfsBlobAsync("./web-assets/hoshina_ref-1234.wav");
    expect(blob).toBeInstanceOf(Blob);
    expect(blob?.type).toBe("audio/wav");
    expect(blob?.size).toBe(4);
    expect(fetchMock).toHaveBeenCalledWith("./web-assets/hoshina_ref-1234.wav");

    const missing = await getVfsBlobAsync("vfs://characters/starter_hoshina/missing.wav");
    expect(missing).toBeUndefined();
  });

  it("assigns valid 0..9 expression indices across prologue branches", () => {
    const initial = createInitialPrologueState("Hoshina");
    expect(initial.segments.every((seg) => seg.spriteIndex >= 0 && seg.spriteIndex < 10)).toBe(true);

    const explore = advancePrologueStep("intro_0", "四处看看，这里都可以做什么？", "Hoshina");
    const importStep = advancePrologueStep("intro_0", "我有自己的角色卡，怎么导入这里？", "Hoshina");
    const apiStep = advancePrologueStep("intro_0", "我想直接配置 API Key 开启自由对话！", "Hoshina");
    const mobileStep = advancePrologueStep("intro_explore_1", "如果是手机版，还能连回电脑端吗？", "Hoshina");
    const fallbackStep = advancePrologueStep("intro_complete", "你好呀星奈", "Hoshina");

    const allIndices = [
      ...explore.segments,
      ...importStep.segments,
      ...apiStep.segments,
      ...mobileStep.segments,
      ...fallbackStep.segments,
    ].map((seg) => seg.spriteIndex);

    expect(new Set(allIndices).size).toBeGreaterThanOrEqual(5);
    for (const idx of allIndices) {
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThan(10);
    }
  });
});
