import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { expect } from "vitest";

import { BackgroundManagerPage } from "../../../features/background-manager/BackgroundManagerPage";
import type { Background } from "../../../entities/config/types";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { ToastProvider } from "../../../shared/ui";
import { MOBILE_TOP_BAR_END_SLOT_ID, MOBILE_TOP_BAR_TITLE_SLOT_ID } from "../../../shared/ui/MobileTopBarSlot";

export function group(name: string): Background {
  return {
    bg_tags: `Scene 1: ${name}\n`,
    bgm_list: [`D:/bgm/${name}.mp3`],
    bgm_tags: "",
    id: `id-${name}`,
    name,
    sprite_prefix: name.toLowerCase(),
    sprites: [{ path: `D:/backgrounds/${name}.png` }],
  };
}

export function deferred<T>() {
  let reject!: (error: Error) => void;
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((ok, no) => {
    resolve = ok;
    reject = no;
  });
  return { promise, reject, resolve };
}

function BackArrow() {
  const navigate = useNavigate();
  return (
    <button onClick={() => navigate(-1)} type="button">
      Back
    </button>
  );
}

export function renderPage() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <I18nProvider language="en">
          <MemoryRouter initialEntries={["/settings/backgrounds"]}>
            <BackArrow />
            <div data-testid="bar-title" id={MOBILE_TOP_BAR_TITLE_SLOT_ID} />
            <div data-testid="bar-end" id={MOBILE_TOP_BAR_END_SLOT_ID} />
            <BackgroundManagerPage />
          </MemoryRouter>
        </I18nProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return client;
}

export const view = () => document.querySelector<HTMLElement>(".background-mobile-view")!;
export const nameInput = () => document.querySelector<HTMLInputElement>("#background-info input")!;
export const trackTagInput = () => document.querySelector<HTMLInputElement>(".background-bgm-row__tag input")!;
export const barTitle = () => within(screen.getByTestId("bar-title"));
export const images = () => within(document.querySelector<HTMLElement>("#background-images")!);
export const createButton = () =>
  document.querySelector<HTMLElement>(".background-page__package-actions > .button--primary")!;

export async function goBack() {
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await waitFor(() => expect(view()).toHaveAttribute("data-view", "list"));
}

export function runMenuRow(row: string) {
  fireEvent.click(within(screen.getByTestId("bar-end")).getByRole("button", { name: "More actions" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: row }));
}

export async function openGroup(name: string) {
  fireEvent.click(await within(view()).findByRole("button", { name: new RegExp(`^${name}`) }));
  await waitFor(() => expect(barTitle().getByRole("heading", { name })).toBeInTheDocument());
}

export function chooseFromAddSheet(row: string, addLabel = "Add backgrounds") {
  fireEvent.click(within(view()).getByRole("button", { name: addLabel }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Add backgrounds" })).getByRole("button", { name: row }));
}

export async function deleteOpenGroup() {
  fireEvent.click(within(screen.getByTestId("bar-end")).getByRole("button", { name: "More actions" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete this group" }));
  fireEvent.click(
    within(await screen.findByRole("dialog", { name: "Delete background" })).getByRole("button", { name: "Delete" }),
  );
  await waitFor(() => expect(view()).toHaveAttribute("data-view", "list"));
}
