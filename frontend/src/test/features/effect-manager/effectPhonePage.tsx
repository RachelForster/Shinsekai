import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { expect } from "vitest";

import { EffectManagerPage } from "../../../features/effect-manager/EffectManagerPage";
import type { Effect } from "../../../entities/config/types";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { ToastProvider } from "../../../shared/ui";
import { MOBILE_TOP_BAR_END_SLOT_ID, MOBILE_TOP_BAR_TITLE_SLOT_ID } from "../../../shared/ui/MobileTopBarSlot";

export function scheme(name: string): Effect {
  return {
    ambient_audio_list: [],
    ambient_layers: [],
    ambient_list: [],
    ambient_tags: "",
    audio_list: [`D:/effects/${name}.wav`],
    audio_tags: "",
    color: "#123456",
    id: `id-${name}`,
    image_audio_list: [],
    image_list: [],
    image_tags: "",
    name,
    prompt_text: "",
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
          <MemoryRouter initialEntries={["/settings/effects"]}>
            <BackArrow />
            <div data-testid="bar-title" id={MOBILE_TOP_BAR_TITLE_SLOT_ID} />
            <div data-testid="bar-end" id={MOBILE_TOP_BAR_END_SLOT_ID} />
            <EffectManagerPage />
          </MemoryRouter>
        </I18nProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return client;
}

export const view = () => document.querySelector<HTMLElement>(".effect-mobile-view")!;
export const nameInput = () => document.querySelector<HTMLInputElement>("#effect-info input")!;
export const colorInput = () => document.querySelector<HTMLInputElement>("#effect-info .effect-color-control input")!;
export const barTitle = () => within(screen.getByTestId("bar-title"));
export const createButton = () =>
  document.querySelector<HTMLElement>(".effect-page__package-actions > .button--primary")!;

export async function goBack() {
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await waitFor(() => expect(view()).toHaveAttribute("data-view", "list"));
}

export function runMenuRow(row: string) {
  fireEvent.click(within(screen.getByTestId("bar-end")).getByRole("button", { name: "More actions" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: row }));
}

export async function deleteOpenScheme() {
  runMenuRow("Delete effect scheme");
  const dialog = await screen.findByRole("dialog", { name: "Delete effect scheme" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(view()).toHaveAttribute("data-view", "list"));
}

export async function openScheme(name: string) {
  fireEvent.click(await within(view()).findByRole("button", { name: new RegExp(`^${name}`) }));
  await waitFor(() => expect(barTitle().getByRole("heading", { name })).toBeInTheDocument());
}

export function openAddSheet(addLabel = "Add effects") {
  fireEvent.click(within(view()).getByRole("button", { name: addLabel }));
  return within(screen.getByRole("dialog", { name: "Add effects" }));
}
