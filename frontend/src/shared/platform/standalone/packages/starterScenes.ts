import { getActiveFrontendLanguage } from "../../../i18n/runtimeLanguage";
import type { Background, TemplateLaunchSession } from "../../slices/workspaceTypes";
import { createStandaloneTemplateTranslator } from "../ai/standaloneTemplateLocales";
import { importBgPackage } from "./bgPackageImport";
import { fetchArchiveBytes } from "./fetchArchiveBytes";

export const BUNDLED_STARTER_BG_PACKAGE_URL = new URL(
  "../../../../../../assets/starter/hoshina/scenes.bg",
  import.meta.url,
).href;

export const STARTER_SCENES_PREFIX = "starter_scenes";

/** The single-picture starter background shipped before the scene group replaced it. */
const LEGACY_BACKGROUND_PREFIX = "starter_observatory";
const LEGACY_BACKGROUND_NAME = "Starlight Observatory";

function starterScenesTranslator() {
  return createStandaloneTemplateTranslator(getActiveFrontendLanguage());
}

export function starterScenesName(): string {
  return starterScenesTranslator()("starter_background_name");
}

/** The group without pictures, for when the bundled archive cannot be read. */
export function createStarterBackground(): Background {
  return {
    name: starterScenesName(),
    sprite_prefix: STARTER_SCENES_PREFIX,
    sprites: [],
    bg_tags: "",
    bgm_list: [],
    bgm_tags: "",
  };
}

export async function importStarterScenes(existing: Background[]): Promise<Background[] | null> {
  const bytes = await fetchArchiveBytes(BUNDLED_STARTER_BG_PACKAGE_URL);
  if (!bytes) return null;
  try {
    const imported = await importBgPackage(bytes, existing);
    if (!imported.length) return null;
    const translate = starterScenesTranslator();
    return imported.map((background) => ({
      ...background,
      name: translate("starter_background_name"),
      bg_tags: translate("starter_background_tags"),
    }));
  } catch {
    return null;
  }
}

function isUntouchedLegacyBackground(background: Background): boolean {
  return (
    background.sprite_prefix === LEGACY_BACKGROUND_PREFIX &&
    background.name === LEGACY_BACKGROUND_NAME &&
    (background.sprites ?? []).length <= 1 &&
    !(background.bgm_list ?? []).length
  );
}

export function hasStarterBackground(backgrounds: Background[]): boolean {
  return backgrounds.some(
    ({ sprite_prefix }) => sprite_prefix === STARTER_SCENES_PREFIX || sprite_prefix === LEGACY_BACKGROUND_PREFIX,
  );
}

/** Swap the old starter background for the scene group, in the same list position. */
export async function replaceLegacyStarterBackground(backgrounds: Background[]): Promise<boolean> {
  const index = backgrounds.findIndex(isUntouchedLegacyBackground);
  if (index < 0 || backgrounds.some(({ sprite_prefix }) => sprite_prefix === STARTER_SCENES_PREFIX)) {
    return false;
  }
  const scenes = await importStarterScenes(backgrounds);
  if (!scenes) return false;
  backgrounds.splice(index, 1, ...scenes);
  return true;
}

/** Point a saved template selection at the scene group after the old background is gone. */
export function retargetLegacyBackgroundSelection(session: TemplateLaunchSession | null | undefined): boolean {
  if (session?.background !== LEGACY_BACKGROUND_NAME) return false;
  session.background = starterScenesName();
  return true;
}
