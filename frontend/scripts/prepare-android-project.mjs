import { spawnSync } from "node:child_process";
import { access, cp, mkdir, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(scriptDir, "..");
const tauriDir = path.join(frontendDir, "src-tauri");
const overlayDir = path.join(tauriDir, "android");
const iconsDir = path.join(tauriDir, "icons", "android");
const defaultAndroidDir = path.join(tauriDir, "gen", "android");

function parseArgs(argv) {
  let skipInit = false;
  let reinit = false;
  let verify = false;
  let androidDir = defaultAndroidDir;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--skip-init") {
      skipInit = true;
    } else if (arg === "--reinit") {
      reinit = true;
    } else if (arg === "--verify") {
      verify = true;
    } else if (arg === "--android-dir") {
      const value = argv[i + 1];
      if (!value) {
        throw new Error("--android-dir requires a path argument.");
      }
      androidDir = path.resolve(value);
      i += 1;
    } else if (arg.startsWith("--android-dir=")) {
      const value = arg.slice("--android-dir=".length);
      if (!value) {
        throw new Error("--android-dir requires a path argument.");
      }
      androidDir = path.resolve(value);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return { skipInit, reinit, verify, androidDir };
}

async function pathExists(targetPath) {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function listFilesRecursively(rootDir, currentDir = rootDir) {
  const entries = await readdir(currentDir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFilesRecursively(rootDir, fullPath)));
    } else if (entry.isFile()) {
      files.push(path.relative(rootDir, fullPath));
    }
  }
  return files.sort();
}

async function verifyOverlay(androidDir) {
  if (!(await pathExists(overlayDir))) {
    throw new Error(`Android overlay directory not found: ${overlayDir}`);
  }
  const overlayFiles = await listFilesRecursively(overlayDir);
  if (overlayFiles.length === 0) {
    throw new Error(`Android overlay directory is empty: ${overlayDir}`);
  }

  const mismatches = [];
  for (const relativePath of overlayFiles) {
    const expectedPath = path.join(overlayDir, relativePath);
    const targetPath = path.join(androidDir, relativePath);
    if (!(await pathExists(targetPath))) {
      mismatches.push(`missing: ${relativePath}`);
      continue;
    }
    const [expectedBytes, targetBytes] = await Promise.all([readFile(expectedPath), readFile(targetPath)]);
    if (Buffer.compare(expectedBytes, targetBytes) !== 0) {
      mismatches.push(`differs: ${relativePath}`);
    }
  }

  if (mismatches.length > 0) {
    throw new Error(`Android overlay verification failed:\n${mismatches.map((item) => `- ${item}`).join("\n")}`);
  }
  console.log(`Verified ${overlayFiles.length} Android overlay file(s) in ${androidDir}.`);
}

function runTauriAndroidInit() {
  const pnpmBin = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  const result = spawnSync(pnpmBin, ["tauri", "android", "init", "--ci", "--skip-targets-install"], {
    cwd: frontendDir,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`pnpm tauri android init failed with exit code ${result.status ?? 1}`);
  }
}

async function applyOverlay(androidDir, { skipInit, reinit }) {
  if (!(await pathExists(overlayDir))) {
    throw new Error(`Android overlay directory not found: ${overlayDir}`);
  }

  if (reinit && !skipInit && (await pathExists(androidDir))) {
    await rm(androidDir, { force: true, recursive: true });
  }

  if (!(await pathExists(androidDir))) {
    if (skipInit) {
      await mkdir(androidDir, { recursive: true });
    } else {
      runTauriAndroidInit();
    }
  }

  await cp(overlayDir, androidDir, {
    errorOnExist: false,
    force: true,
    recursive: true,
  });

  if (await pathExists(iconsDir)) {
    const resDir = path.join(androidDir, "app", "src", "main", "res");
    await cp(iconsDir, resDir, {
      errorOnExist: false,
      force: true,
      recursive: true,
    });
    const staleStockDrawables = [
      path.join(resDir, "drawable", "ic_launcher_background.xml"),
      path.join(resDir, "drawable-v24", "ic_launcher_foreground.xml"),
    ];
    for (const staleFile of staleStockDrawables) {
      await rm(staleFile, { force: true });
    }
  }

  const overlayFiles = await listFilesRecursively(overlayDir);
  console.log(`Applied ${overlayFiles.length} Android overlay file(s) to ${androidDir}.`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.verify) {
    await verifyOverlay(options.androidDir);
    return;
  }
  await applyOverlay(options.androidDir, options);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
