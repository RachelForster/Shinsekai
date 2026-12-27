import { expect, test, type Page } from "@playwright/test";

/**
 * The phone app and its screen for connecting to a computer. The app is the real one that runs on a phone by
 * itself; made up are the native side of the phone, which only does what the test tells it to, and the computer,
 * which answers at an address nobody has.
 */
const COMPUTER = "http://192.168.50.10:8787";
/** Where the native side hands over what comes through a paired link. */
const TUNNEL = "http://127.0.0.1:59871";
const PASSWORD = "made-up-password";
const PC_CHARACTER = "书房的小雨";
/** The one character the phone has by itself. */
const PHONE_CHARACTER = "Hoshina";
const NOBODY_THERE = "看看电脑有没有开机、手机连接的开关有没有打开。";
const PAIRING_LINK = "shinsekai://pair?v=1&eid=made-up-endpoint-01&name=made-up&code=000000&exp=1999999999";

interface Dial {
  command: string;
  fail: (message: string) => void;
  succeed: () => void;
  uri?: string;
}

declare global {
  interface Window {
    CUJ_PHONE: { camera: "denied" | "granted"; dials: Dial[]; hungUp: number; scanned: string };
  }
}

test.setTimeout(90_000);
test.use({
  userAgent:
    "Mozilla/5.0 (Linux; Android 15; Made Up) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
  viewport: { height: 844, width: 390 },
});

test.beforeEach(async ({ page }) => {
  await page.route("https://api.github.com/**", (route) => route.abort());
  await page.addInitScript((tunnel) => {
    const phone: Window["CUJ_PHONE"] = { camera: "granted", dials: [], hungUp: 0, scanned: "" };
    const status = (state: string) => ({
      errorCode: null,
      errorMessage: null,
      localBaseUrl: state === "connected" ? tunnel : null,
      localToken: state === "connected" ? "made-up" : null,
      pathType: state === "connected" ? "direct" : "unknown",
      pcEndpointId: state === "connected" ? "made-up-endpoint-01" : null,
      pcName: state === "connected" ? "书房电脑" : null,
      relayUrl: null,
      rttMs: state === "connected" ? 12 : null,
      state,
    });
    let nextId = 0;
    let lastDial: Promise<unknown> = Promise.resolve();
    const invoke = (command: string, args?: { uri?: string }) => {
      switch (command) {
        case "p2p_mobile_connect":
        case "p2p_mobile_pair":
          lastDial = new Promise((resolve, reject) => {
            phone.dials.push({
              command,
              fail: (message) => reject(message),
              succeed: () => resolve(status("connected")),
              uri: args?.uri,
            });
          });
          return lastDial;
        case "p2p_mobile_disconnect":
          // As on a real phone: a dial that is under way is finished before the native side hangs up.
          return lastDial
            .catch(() => undefined)
            .then(() => new Promise((resolve) => setTimeout(resolve, 20)))
            .then(() => {
              phone.hungUp += 1;
              return status("idle");
            });
        case "p2p_mobile_status":
          return Promise.resolve(status("idle"));
        case "plugin:barcode-scanner|check_permissions":
        case "plugin:barcode-scanner|request_permissions":
          return Promise.resolve({ camera: phone.camera });
        case "plugin:barcode-scanner|scan":
          return Promise.resolve({ content: phone.scanned });
        case "plugin:event|listen":
          return Promise.resolve(++nextId);
        default:
          return Promise.reject(new Error(`unknown command ${command}`));
      }
    };
    window.CUJ_PHONE = phone;
    Object.assign(window, {
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => undefined },
      __TAURI_INTERNALS__: {
        convertFileSrc: (path: string) => path,
        invoke,
        transformCallback: () => ++nextId,
      },
    });
  }, TUNNEL);
});

/**
 * The computer, for a page that has the app open: `state` says how it reacts from now on, `passwords` what it was
 * sent. It has the preview's sample data and one character of its own.
 */
async function startComputer(page: Page, address: string) {
  const computer = {
    passwords: new Set<string | undefined>(),
    state: "on" as "off" | "on" | "refusing" | "silent",
  };
  const config = (await page.evaluate(
    `import("/src/shared/platform/browserPreviewPlatform.ts")
      .then((module) => module.createBrowserPreviewPlatform().config.get())`,
  )) as { characters: Array<{ name: string }> };
  const characters = [{ ...config.characters[0], name: PC_CHARACTER }];
  const data: Record<string, unknown> = { "/api/characters": characters, "/api/config": { ...config, characters } };
  await page.route(`${address}/**`, (route) => {
    computer.passwords.add(route.request().headers()["x-shinsekai-bridge-token"]);
    if (computer.state === "off") return route.abort("connectionrefused");
    if (computer.state === "silent") return undefined;
    const headers = { "access-control-allow-origin": "*" };
    if (computer.state === "refusing") {
      return route.fulfill({ headers, json: { error: "电脑拒绝了这个访问口令" }, status: 403 });
    }
    const json = data[new URL(route.request().url()).pathname];
    return route.fulfill(json ? { headers, json } : { headers, json: { error: "not part of this test" }, status: 404 });
  });
  return computer;
}

test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

/** The phone knows this computer from before; the user hung up last time, unless told otherwise. */
async function pairedBefore(page: Page, userDisconnected = true) {
  await page.addInitScript((hungUp) => {
    localStorage.setItem(
      "shinsekai-remote-bridge-v1",
      JSON.stringify({
        autoConnect: true,
        mode: "remote-pc",
        pcEndpointId: "made-up-endpoint-01",
        pcName: "书房电脑",
        transportType: "iroh",
        userDisconnected: hungUp,
      }),
    );
  }, userDisconnected);
}

/** The card about the computer at the top of the settings tab. */
function card(page: Page) {
  return page.locator(".settings-hub__connect");
}

function screen(page: Page) {
  const sheet = page.getByRole("dialog", { name: "连接电脑" });
  const hero = sheet.locator(".pc-connect-hero");
  return {
    buttons: hero.getByRole("button"),
    hero,
    lanForm: sheet.getByRole("region", { name: "局域网地址" }),
    linkForm: sheet.getByRole("region", { name: "粘贴配对链接" }),
    press: (name: string) => hero.getByRole("button", { exact: true, name }).click(),
    sheet,
    status: hero.locator(".pc-connect-hero__status"),
  };
}

async function openHub(page: Page) {
  await page.goto("/#/settings/more");
  await expect(card(page)).toBeVisible({ timeout: 45_000 });
}

async function openConnection(page: Page) {
  await card(page).getByRole("button").click();
  await expect(screen(page).hero).toBeVisible();
  return screen(page);
}

async function closeConnection(page: Page) {
  const { sheet } = screen(page);
  await sheet.getByRole("button", { exact: true, name: "关闭" }).click();
  await expect(sheet).toBeHidden();
}

function openTab(page: Page, name: string) {
  return page.getByRole("navigation", { name: "移动端底部导航" }).getByRole("link", { name }).click();
}

async function expectDials(page: Page, count: number) {
  await expect.poll(() => page.evaluate(() => window.CUJ_PHONE.dials.length)).toBe(count);
}

/** Ends the dial with that number, counted from 1; without a message it got through. */
async function answerDial(page: Page, number: number, failure = "") {
  await page.evaluate(
    ([index, message]) => {
      const dial = window.CUJ_PHONE.dials[index - 1];
      if (message) dial.fail(message);
      else dial.succeed();
    },
    [number, failure] as const,
  );
}

test("connecting by address brings the computer's characters, and disconnecting gives the phone its own", async ({
  page,
}) => {
  await openHub(page);
  const computer = await startComputer(page, COMPUTER);
  await expect(card(page)).toContainText("未连接");
  await openTab(page, "角色");
  await expect(page.getByText(PHONE_CHARACTER).first()).toBeVisible();
  await openTab(page, "设置");

  const { buttons, hero, lanForm, press, sheet, status } = await openConnection(page);
  await expect(hero.getByRole("heading")).toHaveText("连上你的电脑");
  await expect(buttons).toHaveText(["扫码连接"]);
  await sheet.getByRole("button", { name: "局域网地址" }).click();
  await lanForm.getByLabel("电脑地址").fill(`${COMPUTER}/`);
  await lanForm.getByLabel("访问 Token").fill(PASSWORD);
  await lanForm.getByRole("button", { name: "测试连接" }).click();
  await expect(lanForm.getByRole("status")).toHaveText("已连接电脑端（共 1 个角色）");
  await expect(hero.getByRole("heading")).toHaveText("连上你的电脑");

  await lanForm.getByRole("button", { exact: true, name: "连接" }).click();
  await expect(hero.getByRole("heading")).toHaveText("局域网里的电脑");
  await expect(status).toHaveText("已连接");
  await expect(hero).toContainText("192.168.50.10:8787");
  await expect(buttons).toHaveText(["断开连接", "扫码连接"]);
  expect([...computer.passwords]).toEqual([PASSWORD]);

  await closeConnection(page);
  await expect(card(page)).toContainText("已连接");
  await openTab(page, "角色");
  await expect(page.getByText(PC_CHARACTER).first()).toBeVisible();
  await expect(page.getByText(PHONE_CHARACTER)).toHaveCount(0);

  await openTab(page, "设置");
  await openConnection(page);
  await press("断开连接");
  await expect(hero.getByRole("heading")).toHaveText("连上你的电脑");
  await closeConnection(page);
  await expect(card(page)).toContainText("未连接");
  await openTab(page, "角色");
  await expect(page.getByText(PHONE_CHARACTER).first()).toBeVisible();
  await expect(page.getByText(PC_CHARACTER)).toHaveCount(0);
});

test("an address that does not answer says so, keeps the text, and can be tried again", async ({ page }) => {
  await openHub(page);
  const computer = await startComputer(page, COMPUTER);
  computer.state = "off";
  const { buttons, hero, lanForm, press, sheet, status } = await openConnection(page);
  await sheet.getByRole("button", { name: "局域网地址" }).click();
  const address = lanForm.getByLabel("电脑地址");
  const password = lanForm.getByLabel("访问 Token");

  await lanForm.getByRole("button", { exact: true, name: "连接" }).click();
  await expect(page.locator(".toast")).toContainText("请填写电脑端地址");
  await expect(hero.getByRole("heading")).toHaveText("连上你的电脑");

  await address.fill(COMPUTER);
  await password.fill(PASSWORD);
  await lanForm.getByRole("button", { name: "测试连接" }).click();
  await expect(lanForm.getByRole("alert")).toHaveText(NOBODY_THERE);
  await expect(address).toHaveValue(COMPUTER);
  await expect(password).toHaveValue(PASSWORD);

  await lanForm.getByRole("button", { exact: true, name: "连接" }).click();
  await expect(status).toHaveText("连不上这台电脑");
  await expect(hero).toContainText(NOBODY_THERE);
  await expect(buttons).toHaveText(["再试一次", "断开连接", "扫码连接"]);
  await expect(address).toHaveValue(COMPUTER);
  await expect(password).toHaveValue(PASSWORD);

  await press("再试一次");
  await expect(status).toHaveText("连不上这台电脑");
  computer.state = "on";
  await press("再试一次");
  await expect(status).toHaveText("已连接");
  await expect(buttons).toHaveText(["断开连接", "扫码连接"]);
});

test("a computer that turns the phone away is not shown as connected", async ({ page }) => {
  await openHub(page);
  const computer = await startComputer(page, COMPUTER);
  computer.state = "refusing";
  const { hero, lanForm, sheet, status } = await openConnection(page);
  await sheet.getByRole("button", { name: "局域网地址" }).click();
  await lanForm.getByLabel("电脑地址").fill(COMPUTER);
  await lanForm.getByLabel("访问 Token").fill("wrong");
  await lanForm.getByRole("button", { name: "测试连接" }).click();
  await expect(lanForm.getByRole("alert")).toHaveText("电脑拒绝了这个访问口令");

  await lanForm.getByRole("button", { exact: true, name: "连接" }).click();
  await expect(status).toHaveText("连不上这台电脑");
  await expect(hero).toContainText("电脑拒绝了这个访问口令");
  await closeConnection(page);
  await expect(card(page)).toContainText("已配对，目前没连上");
});

test("a phone that was connected last time connects by itself when the app starts", async ({ page }) => {
  await pairedBefore(page, false);
  await openHub(page);
  await startComputer(page, TUNNEL);
  await expectDials(page, 1);
  await answerDial(page, 1);
  await expect(card(page)).toContainText("书房电脑已连接");
});

test("a try that was called off stays off, even when it gets through late", async ({ page }) => {
  await pairedBefore(page);
  await openHub(page);
  await startComputer(page, TUNNEL);
  await expect(card(page)).toContainText("书房电脑已配对，目前没连上");
  const { buttons, hero, press, status } = await openConnection(page);
  await expect(hero.getByRole("heading")).toHaveText("书房电脑");
  await expect(status).toHaveText("没有连接");
  await expect(buttons).toHaveText(["连接"]);

  await press("连接");
  await expect(status).toHaveText("正在连接…");
  await expect(buttons).toHaveText(["取消"]);
  await expectDials(page, 1);
  await press("取消");
  await expect(status).toHaveText("没有连接");
  await expect(buttons).toHaveText(["连接"]);
  await answerDial(page, 1);
  await expect(buttons).toBeEnabled();
  await expect(status).toHaveText("没有连接");

  await press("连接");
  await expectDials(page, 2);
  await answerDial(page, 2);
  await expect(status).toHaveText("已连接 · 直连 · 12 ms");
  await expect(buttons).toHaveText(["断开连接"]);
  await closeConnection(page);
  await expect(card(page)).toContainText("书房电脑已连接");
  await openTab(page, "角色");
  await expect(page.getByText(PC_CHARACTER).first()).toBeVisible();
});

test("right after a try was called off the next one can be started", async ({ page }) => {
  await pairedBefore(page);
  await openHub(page);
  await startComputer(page, TUNNEL);
  const { buttons, press, status } = await openConnection(page);
  await press("连接");
  await expectDials(page, 1);
  await press("取消");
  await expect(status).toHaveText("没有连接");

  // The phone is still busy with the first try; that can take half a minute.
  await expect(buttons).toHaveText(["连接"]);
  await expect(buttons).toBeEnabled();
  await press("连接");
  await expect(status).toHaveText("正在连接…");
  await expect(buttons).toHaveText(["取消"]);
  await answerDial(page, 1, "[PEER_OFFLINE] nobody there");
  await expectDials(page, 2);
  await expect.poll(() => page.evaluate(() => window.CUJ_PHONE.hungUp)).toBe(1);
  await expect(status).toHaveText("正在连接…");
  await expect(buttons).toHaveText(["取消"]);
  await answerDial(page, 2);
  await expect(status).toHaveText("已连接 · 直连 · 12 ms");
});

test("while the computer is off the phone keeps trying, until it is told to stop", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-25T10:00:00Z") });
  await pairedBefore(page);
  await openHub(page);
  const { buttons, hero, press, status } = await openConnection(page);
  await page.clock.pauseAt(new Date("2026-12-25T10:30:00Z"));

  await press("连接");
  await expectDials(page, 1);
  await answerDial(page, 1, "[PEER_OFFLINE] nobody there");
  await expect(status).toHaveText("断开了，正在重连…");
  await expect(hero).toContainText(NOBODY_THERE);
  await expect(hero).toContainText("（第 1 次）");
  await expect(buttons).toHaveText(["立即重连", "停止重连"]);

  await page.clock.runFor(2_000);
  await expectDials(page, 2);
  await expect(status).toHaveText("正在连接…");
  await answerDial(page, 2, "[PEER_OFFLINE] nobody there");
  await expect(hero).toContainText("（第 2 次）");
  await press("立即重连");
  await expectDials(page, 3);
  await answerDial(page, 3, "[PEER_OFFLINE] nobody there");
  await expect(hero).toContainText("（第 3 次）");

  await press("停止重连");
  await expect(status).toHaveText("没有连接");
  await expect(buttons).toHaveText(["连接"]);
  await page.clock.runFor(120_000);
  await expectDials(page, 3);
  await expect(status).toHaveText("没有连接");
});

test("a phone the computer no longer accepts is asked to scan again", async ({ page }) => {
  await pairedBefore(page);
  await openHub(page);
  await startComputer(page, TUNNEL);
  const { buttons, hero, press, status } = await openConnection(page);
  await press("连接");
  await expectDials(page, 1);
  await answerDial(page, 1, "[DEVICE_REVOKED] no longer allowed");
  await expect(status).toHaveText("电脑取消了授权");
  await expect(hero.getByRole("alert")).toHaveText("请在电脑上重新生成二维码，再扫一次。");
  await expect(buttons).toHaveText(["重新扫码"]);

  await page.evaluate((link) => (window.CUJ_PHONE.scanned = link), PAIRING_LINK);
  await press("重新扫码");
  await expectDials(page, 2);
  expect(await page.evaluate(() => window.CUJ_PHONE.dials[1].uri)).toBe(PAIRING_LINK);
  await answerDial(page, 2);
  await expect(status).toHaveText("已连接 · 直连 · 12 ms");
});

test("a new phone pairs by scanning once the camera is allowed, and is asked before it forgets", async ({ page }) => {
  await openHub(page);
  await startComputer(page, TUNNEL);
  const { buttons, hero, press, sheet, status } = await openConnection(page);
  await page.evaluate((link) => Object.assign(window.CUJ_PHONE, { camera: "denied", scanned: link }), PAIRING_LINK);
  await press("扫码连接");
  await expect(hero.getByRole("alert")).toContainText("未授予相机权限");
  await expectDials(page, 0);
  await expect(buttons).toHaveText(["扫码连接"]);

  await page.evaluate(() => (window.CUJ_PHONE.camera = "granted"));
  await press("扫码连接");
  await expectDials(page, 1);
  await answerDial(page, 1);
  await expect(hero.getByRole("heading")).toHaveText("书房电脑");
  await expect(hero.getByRole("alert")).toHaveCount(0);
  await expect(status).toHaveText("已连接 · 直连 · 12 ms");

  await sheet.getByRole("button", { name: "解除绑定" }).click();
  const question = page.getByRole("dialog", { name: "解除绑定？" });
  await expect(question).toContainText("书房电脑");
  await question.getByRole("button", { name: "取消" }).click();
  await expect(status).toHaveText("已连接 · 直连 · 12 ms");
  await sheet.getByRole("button", { name: "解除绑定" }).click();
  await question.getByRole("button", { exact: true, name: "解除" }).click();
  await expect(hero.getByRole("heading")).toHaveText("连上你的电脑");
  await closeConnection(page);
  await expect(card(page)).toContainText("未连接");
});

test("a pairing link that does not work stays in the field with the reason", async ({ page }) => {
  await openHub(page);
  await startComputer(page, TUNNEL);
  const { hero, linkForm, sheet, status } = await openConnection(page);
  await sheet.getByRole("button", { name: "粘贴配对链接" }).click();
  const field = linkForm.getByRole("textbox", { name: "粘贴配对链接" });
  const pair = linkForm.getByRole("button", { exact: true, name: "配对" });
  await expect(pair).toBeDisabled();

  await field.fill("https://example.com/not-a-pairing-link");
  await pair.click();
  await expect(linkForm.getByRole("alert")).toContainText("配对链接无效");
  await expect(field).toHaveValue("https://example.com/not-a-pairing-link");
  await expectDials(page, 0);

  await field.fill(PAIRING_LINK);
  await expect(linkForm.getByRole("alert")).toHaveCount(0);
  await pair.click();
  await expectDials(page, 1);
  await answerDial(page, 1, "[PAIR_CODE_EXPIRED] too late");
  await expect(linkForm.getByRole("alert")).toContainText("配对二维码已过期");
  await expect(field).toHaveValue(PAIRING_LINK);

  await pair.click();
  await expectDials(page, 2);
  await answerDial(page, 2);
  await expect(hero.getByRole("heading")).toHaveText("书房电脑");
  await expect(status).toHaveText("已连接 · 直连 · 12 ms");
  await expect(field).toHaveValue("");
});

test("a phone that has just paired can hang up although the computer has gone quiet", async ({ page }) => {
  await openHub(page);
  const computer = await startComputer(page, TUNNEL);
  computer.state = "silent";
  const { buttons, press, status } = await openConnection(page);
  await page.evaluate((link) => (window.CUJ_PHONE.scanned = link), PAIRING_LINK);
  await press("扫码连接");
  await expectDials(page, 1);
  await answerDial(page, 1);
  await expect(status).toHaveText("已连接 · 直连 · 12 ms");
  await expect(buttons).toHaveText(["断开连接"]);

  await expect(buttons).toBeEnabled();
  await press("断开连接");
  await expect(status).toHaveText("没有连接");
  await expect(buttons).toHaveText(["连接"]);
});
