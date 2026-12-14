import { defineConfig, devices } from "@playwright/test";

/**
 * Checks of the chat stage UI (dock, toolbar, phone layout) in the theme preview. No backend needed.
 *
 *   pnpm test:stage-ui   run the checks
 *   pnpm demo:stage-ui   the same run, slowed down in a visible browser, saved as a video
 *
 * STAGE_UI_THEME_JSON=<path to a theme.json> checks that theme instead of the built-in one.
 * STAGE_UI_BROWSER picks the browser: "msedge" (default, already on Windows), "chrome", or "chromium"
 * for Playwright's own (needs `pnpm exec playwright install chromium`).
 */
const port = Number(process.env.STAGE_UI_PORT ?? 6184);
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? `http://127.0.0.1:${port}`;
const demo = process.env.STAGE_UI_DEMO === "1";
const viewport = { height: 900, width: 1440 };
const browser = process.env.STAGE_UI_BROWSER ?? "msedge";
const channel = browser === "chromium" ? undefined : browser;

export default defineConfig({
  fullyParallel: false,
  outputDir: demo ? "./test-results/stage-ui-demo" : "./test-results/stage-ui",
  projects: [{ name: "desktop", use: { ...devices["Desktop Chrome"], channel, viewport } }],
  reporter: [["list"]],
  testDir: "./e2e",
  testMatch: "stage-ui.spec.ts",
  timeout: demo ? 300_000 : 90_000,
  use: {
    baseURL,
    colorScheme: "dark",
    headless: !demo,
    launchOptions: { slowMo: demo ? 350 : 0 },
    locale: "zh-CN",
    trace: "retain-on-failure",
    video: demo ? { mode: "on", size: viewport } : "off",
  },
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : {
        command: `pnpm exec vite --host 127.0.0.1 --port ${port} --strictPort`,
        reuseExistingServer: true,
        timeout: 120_000,
        url: baseURL,
      },
  workers: 1,
});
