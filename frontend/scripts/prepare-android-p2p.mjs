import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "..");
const srcTauriDir = path.join(frontendDir, "src-tauri");
const sourceConfig = path.join(srcTauriDir, "android", "network_security_config.xml");
const androidMainDir = path.join(srcTauriDir, "gen", "android", "app", "src", "main");
const manifestPath = path.join(androidMainDir, "AndroidManifest.xml");
const targetConfigDir = path.join(androidMainDir, "res", "xml");
const targetConfigPath = path.join(targetConfigDir, "network_security_config.xml");

export function applyAndroidP2pSecurityConfig() {
  if (!existsSync(sourceConfig)) {
    throw new Error(`Missing source network_security_config.xml at ${sourceConfig}`);
  }
  if (!existsSync(androidMainDir) || !existsSync(manifestPath)) {
    console.log("[prepare-android-p2p] Android gen/ project not generated yet; skipping.");
    return false;
  }

  mkdirSync(targetConfigDir, { recursive: true });
  copyFileSync(sourceConfig, targetConfigPath);

  const manifest = readFileSync(manifestPath, "utf8");
  if (!manifest.includes("android:networkSecurityConfig=")) {
    const updated = manifest.replace(
      /<application\b/,
      '<application\n        android:networkSecurityConfig="@xml/network_security_config"',
    );
    if (updated === manifest) {
      throw new Error("Could not find <application> tag in AndroidManifest.xml");
    }
    writeFileSync(manifestPath, updated, "utf8");
  }
  console.log(`[prepare-android-p2p] Installed ${targetConfigPath} and verified AndroidManifest.xml`);
  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  applyAndroidP2pSecurityConfig();
}
