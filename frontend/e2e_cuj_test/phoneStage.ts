import { expect, type Locator, type Page } from "@playwright/test";

import type { ChatSnapshot, ShinsekaiPlatform } from "../src/shared/platform/types";
import { openControlledApp } from "./controlledApp";

/** The parts of the phone's stage that more than one journey uses. */
export const button = (root: Locator | Page, name: string) => root.getByRole("button", { name, exact: true });
export const more = (page: Page) => button(page, "更多");
export const drawer = (page: Page) => page.getByRole("dialog", { name: "更多操作" });
export const message = (page: Page) => page.getByRole("textbox", { name: "输入对白" });
export const usagePage = (page: Page) => page.getByRole("dialog", { name: "实际用量与费用" });

export async function openStage(page: Page) {
  await openControlledApp(page, "/chat");
  await expect(more(page)).toBeVisible({ timeout: 60_000 });
}

/** The preview's chats have no session id. On the computer they do, and only such a chat is ended by its stage. */
export async function giveSessionId(page: Page) {
  await page.evaluate(() => {
    const { chat } = (window as unknown as { __SHINSEKAI_IPC__: ShinsekaiPlatform }).__SHINSEKAI_IPC__;
    const { getSnapshot, subscribeEvents } = chat;
    const withId = (snapshot: ChatSnapshot) => ({ ...snapshot, sessionId: "cuj-session" });
    chat.getSnapshot = async () => withId(await getSnapshot());
    chat.subscribeEvents = (listener) =>
      subscribeEvents((event) =>
        listener(event.type === "snapshot" ? { ...event, snapshot: withId(event.snapshot) } : event),
      );
  });
}

/** Opens the drawer, turns to the page the entry is on and taps it. */
export async function chooseFromMore(page: Page, entry: string) {
  await more(page).click();
  const tile = button(drawer(page), entry);
  await expect(tile).toBeVisible();
  const onFirstPage = await tile.evaluate((element) => !element.parentElement?.previousElementSibling);
  if (!onFirstPage) await drawer(page).locator(".phone-stage-drawer__dots").click();
  await expect(tile).toBeInViewport({ ratio: 1 });
  await tile.click();
  await expect(drawer(page)).toHaveCount(0);
}
