import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** The page of `tools/subscription_viewer`: the subscription list on its own, without the app. */
export default defineConfig({
  base: "./",
  build: {
    assetsInlineLimit: 0,
    emptyOutDir: true,
    modulePreload: { polyfill: false },
    outDir: "../../../../../dist/subscription-viewer/page",
  },
  plugins: [react()],
  root: "src/modules/subscription-usage/viewer",
});
