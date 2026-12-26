// Plays the stage UI checks slowly in a visible browser and saves each as a video (pnpm demo:stage-ui).
import { spawnSync } from "node:child_process";

const result = spawnSync(
  "pnpm",
  ["exec", "playwright", "test", "--config=playwright.stage-ui.config.ts", ...process.argv.slice(2)],
  {
    env: { ...process.env, STAGE_UI_DEMO: "1" },
    shell: true,
    stdio: "inherit",
  },
);
console.log("\nVideos: frontend/test-results/stage-ui-demo/<test name>/video.webm");
process.exit(result.status ?? 1);
