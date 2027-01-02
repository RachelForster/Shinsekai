import path from "node:path";

import { expect, type APIRequestContext, type Page } from "@playwright/test";

/** What the smoke tests against a running Python bridge share. They are skipped without one. */
export const apiBase = process.env.SHINSEKAI_API_BASE ?? "http://127.0.0.1:8787";
export const projectRoot = process.env.SHINSEKAI_PROJECT_ROOT ?? path.resolve(process.cwd(), "..");
export const hasLiveBridge = Boolean(process.env.SHINSEKAI_API_BASE && process.env.SHINSEKAI_PROJECT_ROOT);
export const LIVE_BRIDGE_HINT = "Set SHINSEKAI_API_BASE and SHINSEKAI_PROJECT_ROOT to run live bridge smoke tests.";

export async function requestJson<T>(
  request: APIRequestContext,
  method: "get" | "post",
  endpoint: string,
  data?: unknown,
) {
  const response =
    method === "get"
      ? await request.get(`${apiBase}${endpoint}`)
      : await request.post(`${apiBase}${endpoint}`, { data });
  expect(response.ok(), `${method.toUpperCase()} ${endpoint}`).toBeTruthy();
  return (await response.json()) as T;
}

function field(page: Page, label: string) {
  return page.locator(".field-row").filter({ hasText: label }).first();
}

export function fieldControl(page: Page, label: string, selector: string) {
  return field(page, label).locator(selector).first();
}
