import { expect, test, type Page } from "@playwright/test";

import { expectHeldCalls, goToRoute, holdCalls, openControlledApp, releaseCalls } from "./controlledApp";

const assets = {
  backgrounds: { label: "名称", select: ".background-page__group-select" },
  effects: { label: "方案名称", select: ".effect-page__group-select" },
} as const;

type Kind = keyof typeof assets;
interface StoredAssets {
  list: () => Promise<{ name: string }[]>;
  save: (item: Record<string, unknown>) => Promise<unknown>;
}
type PreviewWindow = Window & { __SHINSEKAI_IPC__: Record<Kind, StoredAssets> };

/** Copies the preview's own item, with an id: every item on the computer has one, unlike the preview's. */
const addItem = (page: Page, kind: Kind, name: string) =>
  page.evaluate(
    async ([key, itemName]) => {
      const { [key]: platform } = (window as unknown as PreviewWindow).__SHINSEKAI_IPC__;
      const [item] = await platform.list();
      await platform.save({ ...item, id: "cuj", name: itemName, sprite_prefix: "cuj" });
    },
    [kind, name] as const,
  );

/** The names as the platform has them, which is what a restart would show. */
const storedNames = (page: Page, kind: Kind) =>
  page.evaluate(async (key) => {
    const items = await (window as unknown as PreviewWindow).__SHINSEKAI_IPC__[key].list();
    return items.map((item) => item.name);
  }, kind);

test.setTimeout(90_000);
test.use({ viewport: { height: 800, width: 1280 } });

for (const kind of ["backgrounds", "effects"] as const) {
  test(`${kind}: the new name shows when the page is opened again before the rename is saved`, async ({ page }) => {
    const { label, select } = assets[kind];
    const nameField = page.getByLabel(label, { exact: true });
    const confirmButton = page.getByRole("button", { exact: true, name: `确认: ${label}` });
    const itemSelect = page.locator(select).getByRole("combobox");
    const openItem = async () => {
      await goToRoute(page, `/settings/${kind}`);
      await itemSelect.click();
      await page.getByRole("option", { exact: true, name: "海边小镇" }).click();
      await expect(nameField).toHaveValue("海边小镇");
    };
    await openControlledApp(page, "/settings/system");
    await addItem(page, kind, "海边小镇");
    await openItem();
    await holdCalls(page, `${kind}.save`);
    await nameField.fill("旧书店");
    await confirmButton.click();
    await expectHeldCalls(page, `${kind}.save`);
    await goToRoute(page, "/settings/system");
    await expect(nameField).toHaveCount(0);
    await openItem();

    await releaseCalls(page, `${kind}.save`);
    await expect(itemSelect).toHaveText("旧书店");
    await expect(nameField).toHaveValue("旧书店");
    await expect(confirmButton).toBeHidden();
    expect((await storedNames(page, kind)).slice(1)).toEqual(["旧书店"]);
  });
}
