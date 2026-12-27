import { expect, type Page } from "@playwright/test";

/**
 * The real app on the in-memory preview data, with a hand on its calls: one call can be held until the
 * test lets it go, or made to fail once. That is how these journeys reach the moments a quick preview
 * never shows - a save that is still running, an upload that ends after the page was left.
 *
 * Calls are named "group.method", the way the app reaches them (`characters.save`).
 */
interface CujControls {
  calls: Record<string, number>;
  failures: Record<string, string>;
  held: Record<string, Array<() => void>>;
}

declare global {
  interface Window {
    CUJ_CONTROLS: CujControls;
  }
}

const APP_PATH = "/cuj-controlled-app";

const PAGE = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover"></head>
<body><div id="root"></div><script type="module">
import RefreshRuntime from "/@react-refresh";
RefreshRuntime.injectIntoGlobalHook(window);
window.$RefreshReg$ = () => {};
window.$RefreshSig$ = () => (type) => type;
window.__vite_plugin_react_preamble_installed__ = true;
const { createBrowserPreviewPlatform } = await import("/src/shared/platform/browserPreviewPlatform.ts");
const controls = { calls: {}, failures: {}, held: {} };
const platform = createBrowserPreviewPlatform();
for (const [group, methods] of Object.entries(platform)) {
  if (!methods || typeof methods !== "object") continue;
  for (const [method, original] of Object.entries(methods)) {
    if (typeof original !== "function") continue;
    const name = group + "." + method;
    methods[method] = (...args) => {
      controls.calls[name] = (controls.calls[name] ?? 0) + 1;
      const failure = controls.failures[name];
      if (failure !== undefined) {
        delete controls.failures[name];
        return Promise.reject(new Error(failure));
      }
      const waiting = controls.held[name];
      if (waiting) {
        return new Promise((resolve) => waiting.push(resolve)).then(() => original.apply(methods, args));
      }
      return original.apply(methods, args);
    };
  }
}
window.CUJ_CONTROLS = controls;
window.__SHINSEKAI_IPC__ = platform;
await import("/src/main.tsx");
</script></body></html>`;

/**
 * Opens the app at a route such as "/settings/characters" and waits until its page is drawn: the first
 * load of a dev server takes longer than one check waits.
 */
export async function openControlledApp(page: Page, route: string) {
  await page.route(
    (url) => url.pathname === APP_PATH,
    (handler) => handler.fulfill({ body: PAGE, contentType: "text/html; charset=utf-8" }),
  );
  await page.goto(`${APP_PATH}#${route}`);
  await page.waitForFunction(() => Boolean(window.CUJ_CONTROLS), undefined, { timeout: 60_000 });
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(".route-loading")).toHaveCount(0, { timeout: 60_000 });
}

/** Moves to another page of the app without loading it anew, so the data stays. */
export async function goToRoute(page: Page, route: string) {
  await page.evaluate((hash) => {
    window.location.hash = hash;
  }, route);
}

/** From now on, this call waits until `releaseCalls`. */
export async function holdCalls(page: Page, name: string) {
  await page.evaluate((call) => {
    window.CUJ_CONTROLS.held[call] ??= [];
  }, name);
}

/** Waits until at least `count` calls are being held. */
export async function expectHeldCalls(page: Page, name: string, count = 1) {
  await expect
    .poll(() => page.evaluate((call) => window.CUJ_CONTROLS.held[call]?.length ?? 0, name), { timeout: 10_000 })
    .toBeGreaterThanOrEqual(count);
}

/** Lets the held calls run, and later ones pass straight through. */
export async function releaseCalls(page: Page, name: string) {
  await page.evaluate((call) => {
    const waiting = window.CUJ_CONTROLS.held[call] ?? [];
    delete window.CUJ_CONTROLS.held[call];
    waiting.forEach((resume) => resume());
  }, name);
}

/** The next call fails with this message; the one after it works again. */
export async function failNextCall(page: Page, name: string, message: string) {
  await page.evaluate(
    ([call, text]) => {
      window.CUJ_CONTROLS.failures[call] = text;
    },
    [name, message] as const,
  );
}

export async function callCount(page: Page, name: string): Promise<number> {
  return page.evaluate((call) => window.CUJ_CONTROLS.calls[call] ?? 0, name);
}
