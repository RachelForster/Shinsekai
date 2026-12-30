import { expect, test, type Page } from "@playwright/test";

/**
 * Light, dusk and dark, picked for good or left to the device or to the clock.
 * The page is judged by the colour it really has, not only by the attributes on <html>.
 */
const STORAGE_KEY = "shinsekai-color-scheme";

type Scheme = "dark" | "dusk" | "light";
type Rgb = { b: number; g: number; r: number };
type Frame = { background: string; palette: string | null; scheme: string | null; started?: boolean };

declare global {
  interface Window {
    CUJ_FRAMES: Frame[];
  }
}

const LABELS = { clock: "按时间", dark: "暗色", dusk: "暮色", light: "亮色", system: "跟随系统" } as const;

test.setTimeout(60_000);
test.use({ colorScheme: "light", timezoneId: "Asia/Shanghai" });

function picker(page: Page) {
  return page.getByRole("radiogroup", { name: "外观" });
}

function choice(page: Page, name: keyof typeof LABELS) {
  return picker(page).getByRole("radio", { name: new RegExp(`^${LABELS[name]}`) });
}

async function openSettings(page: Page) {
  await page.goto("/#/settings/api");
  await expect(picker(page)).toBeVisible({ timeout: 45_000 });
}

/** What a colour from the styles comes to on the screen. */
async function paint(page: Page, colours: string[]): Promise<Rgb[]> {
  return page.evaluate((list) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    return list.map((colour) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = colour;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
      return { b, g, r };
    });
  }, colours);
}

/** The colours of the page behind everything and of the words on it. */
async function pageColours(page: Page) {
  const colours = await page.evaluate(() => {
    const shell = getComputedStyle(document.querySelector(".app-shell")!);
    return [shell.backgroundColor, shell.color];
  });
  const [background, text] = await paint(page, colours);
  return { background, text };
}

const brightness = ({ b, g, r }: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Which of the three the page looks like: dark is close to grey, dusk is dark and clearly blue. */
function looksLike({ background, text }: { background: Rgb; text: Rgb }): Scheme | "unreadable" {
  if (Math.abs(brightness(background) - brightness(text)) < 120) return "unreadable";
  if (brightness(background) > 200) return "light";
  return background.b - background.r > 15 ? "dusk" : "dark";
}

async function expectScheme(page: Page, scheme: Scheme) {
  await expect.poll(async () => looksLike(await pageColours(page))).toBe(scheme);
}

async function expectMarks(page: Page, scheme: "dark" | "light" | null, palette: "dusk" | null) {
  const marks = await page.evaluate(() => ({
    palette: document.documentElement.getAttribute("data-color-palette"),
    scheme: document.documentElement.getAttribute("data-color-scheme"),
  }));
  expect(marks).toEqual({ palette, scheme });
}

/** Notes from the very first frame on how the page looks, until the app is on it. */
async function watchFrames(page: Page) {
  await page.addInitScript(() => {
    const frames: Frame[] = (window.CUJ_FRAMES = []);
    const look = () => {
      const root = document.documentElement;
      const styled = document.body && getComputedStyle(document.body).backgroundColor !== "rgba(0, 0, 0, 0)";
      if (styled) {
        frames.push({
          background: getComputedStyle(document.body).backgroundColor,
          palette: root.getAttribute("data-color-palette"),
          scheme: root.getAttribute("data-color-scheme"),
          started: Boolean(document.querySelector(".app-shell")),
        });
      }
      if (!frames.at(-1)?.started) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}

/** Every different look the page had while it was starting. */
async function looksWhileStarting(page: Page) {
  await page.waitForFunction(() => window.CUJ_FRAMES.at(-1)?.started, undefined, { timeout: 45_000 });
  return page.evaluate(() => [
    ...new Set(
      window.CUJ_FRAMES.map(({ background, palette, scheme }) => JSON.stringify({ background, palette, scheme })),
    ),
  ]);
}

test("light, dusk and dark each paint the page differently", async ({ page }) => {
  await openSettings(page);
  const backgrounds = new Set<string>();
  for (const [scheme, mark, palette] of [
    ["dusk", "dark", "dusk"],
    ["dark", "dark", null],
    ["light", "light", null],
  ] as const) {
    await choice(page, scheme).check();
    await expectScheme(page, scheme);
    await expectMarks(page, mark, palette);
    backgrounds.add(JSON.stringify((await pageColours(page)).background));
  }
  expect(backgrounds.size).toBe(3);
});

test("the choice is there again after a reload, and the app never shows in another scheme first", async ({ page }) => {
  await openSettings(page);
  await choice(page, "dusk").check();
  await expectScheme(page, "dusk");
  const dusk = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);

  await watchFrames(page);
  await page.reload();

  expect(await looksWhileStarting(page)).toEqual([
    JSON.stringify({ background: dusk, palette: "dusk", scheme: "dark" }),
  ]);
  await expect(choice(page, "dusk")).toBeChecked();
  await expectScheme(page, "dusk");
});

// The built page links its styles in <head> while the app's script comes later, so the browser may paint in between.
test("the first frame of the built page is already in the chosen scheme", async ({ page }) => {
  await page.addInitScript(([key]) => localStorage.setItem(key, "dark"), [STORAGE_KEY]);
  await watchFrames(page);
  await page.route(
    (url) => url.pathname === "/",
    async (route) => {
      const response = await route.fetch();
      const styles = ["color", "dusk", "tokens", "global"]
        .map((name) => `<link rel="stylesheet" href="/src/shared/theme/${name}.css">`)
        .join("");
      await route.fulfill({ body: (await response.text()).replace("</title>", `</title>${styles}`), response });
    },
  );

  await page.goto("/#/settings/characters");

  const looks = (await looksWhileStarting(page)).map((look) => JSON.parse(look) as Frame);
  const backgrounds = await paint(
    page,
    looks.map(({ background }) => background),
  );
  expect(backgrounds.map((background) => (brightness(background) > 128 ? "light" : "dark"))).not.toContain("light");
});

for (const [stored, system] of [
  ["dark", "light"],
  ["light", "dark"],
] as const) {
  test(`a ${stored} choice from an earlier version holds on every page of a ${system} device`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: system });
    await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [STORAGE_KEY, stored]);

    await page.goto("/#/settings/characters");
    await expect(page.locator(".app-shell")).toBeVisible({ timeout: 45_000 });
    await expectScheme(page, stored);

    await page.goto("/#/settings/api");
    await expect(choice(page, stored)).toBeChecked();
    await expectScheme(page, stored);
  });
}

test("following the system changes with the device, and a picked scheme does not", async ({ page }) => {
  await openSettings(page);
  await expect(choice(page, "system")).toBeChecked();
  await expectScheme(page, "light");

  await page.emulateMedia({ colorScheme: "dark" });
  await expectScheme(page, "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expectScheme(page, "light");

  await choice(page, "dusk").check();
  await expectScheme(page, "dusk");
  await page.emulateMedia({ colorScheme: "dark" });
  await expectScheme(page, "dusk");

  await choice(page, "system").check();
  await expectScheme(page, "dark");
  await expectMarks(page, null, null);
  await page.emulateMedia({ colorScheme: "light" });
  await expectScheme(page, "light");
});

test("by the clock it is light from 6, dusk from 17 and dark from 21", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-25T16:30:00+08:00") });
  await openSettings(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await choice(page, "clock").check();
  await expectScheme(page, "light");

  // [how long to wait, the time it then is, how the page looks]
  for (const [wait, time, scheme] of [
    ["29:00", "16:59", "light"],
    ["02:00", "17:01", "dusk"],
    ["03:58:00", "20:59", "dusk"],
    ["02:00", "21:01", "dark"],
    ["08:58:00", "05:59", "dark"],
    ["02:00", "06:01", "light"],
  ] as const) {
    await page.clock.fastForward(wait);
    expect(await page.evaluate(() => new Date().toTimeString().slice(0, 5))).toBe(time);
    await expectScheme(page, scheme);
  }

  await choice(page, "light").check();
  await page.clock.fastForward("16:00:00");
  expect(await page.evaluate(() => new Date().getHours())).toBe(22);
  await expectMarks(page, "light", null);
  await expectScheme(page, "light");
});

test("a choice made in one window reaches the other one", async ({ context, page }) => {
  await openSettings(page);
  const other = await context.newPage();
  await openSettings(other);
  await expectScheme(other, "light");

  await choice(page, "dusk").check();

  await expect(choice(other, "dusk")).toBeChecked();
  await expectScheme(other, "dusk");
});

test("on a phone the settings tab names the appearance and changes it from a sheet", async ({ page }) => {
  await page.setViewportSize({ height: 844, width: 390 });
  await page.goto("/#/settings/more");
  const row = page.getByRole("button", { name: /^外观/ });
  await expect(row).toHaveText("外观跟随系统", { timeout: 45_000 });
  await expectScheme(page, "light");

  await row.click();
  const sheet = page.getByRole("dialog", { name: "外观" });
  await sheet.getByRole("radio", { exact: true, name: "暮色" }).check();
  await expectScheme(page, "dusk");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(row).toHaveText("外观暮色");

  await page.reload();
  await expect(row).toHaveText("外观暮色", { timeout: 45_000 });
  await expectScheme(page, "dusk");
});
