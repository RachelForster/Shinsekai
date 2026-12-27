import { expect, type Page } from "@playwright/test";

export function collectPageErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(message.text());
    }
  });
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  return errors;
}

export async function expectNoPageErrors(errors: string[]) {
  expect(errors.filter((error) => !error.includes("Failed to load resource"))).toEqual([]);
}
