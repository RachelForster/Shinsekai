import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { UsageCostPanel } from "../../../features/chat-stage/components/UsageCostPanel";
import { I18nProvider } from "../../../shared/i18n";
import { getPlatform } from "../../../shared/platform/platform";
import { createUsagePreviewPlatform } from "../../../shared/platform/slices/usagePreviewPlatform";
import type { UsageBalance, UsagePrefilledBalance, UsageSummary } from "../../../shared/platform/types";

type Answers = {
  balances?: UsageBalance[];
  prefilled?: UsagePrefilledBalance[];
  summary?: Partial<UsageSummary>;
};

async function renderPhone({ balances, prefilled = [], summary = {} }: Answers = {}, currentChat = false) {
  const preview = createUsagePreviewPlatform();
  const sample = await preview.summary();
  const { usage } = getPlatform();
  vi.spyOn(usage, "summary").mockResolvedValue({ ...sample, ...summary });
  vi.spyOn(usage, "balances").mockResolvedValue({
    balances: balances ?? (await preview.balances()).balances,
    prefilled,
  });
  await act(async () => {
    render(
      <I18nProvider language="en">
        <UsageCostPanel currentChat={currentChat} initialRange="today" phoneLayout />
      </I18nProvider>,
    );
  });
  return usage;
}

const section = (title: string) =>
  within(screen.getByRole("heading", { name: title }).closest("section") as HTMLElement);
const providerCard = (name: string) =>
  within(section("Balances").getByText(name, { exact: true }).closest("li") as HTMLElement);

describe("the usage page on a phone", () => {
  afterEach(() => vi.restoreAllMocks());

  it("shows a balance the provider reports, and offers to type in the others on their own cards", async () => {
    const usage = await renderPhone();
    expect(providerCard("Deepseek").getByText("¥18.40 left")).toBeVisible();
    expect(providerCard("Deepseek").queryByRole("button", { name: "Enter a balance" })).toBeNull();
    // Only seen in the usage rows: nobody was asked for its balance, so it can be typed in as well.
    expect(providerCard("siliconflow").getByRole("button", { name: "Enter a balance" })).toBeVisible();

    const save = vi.spyOn(usage, "setPrefilledBalance").mockResolvedValue({ prefilled: [] });
    const gemini = providerCard("Gemini");
    fireEvent.click(gemini.getByRole("button", { name: "Enter a balance" }));
    expect(gemini.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.change(gemini.getByLabelText("Amount"), { target: { value: "70" } });
    fireEvent.change(gemini.getByRole("combobox", { name: "Currency" }), { target: { value: "USD" } });
    fireEvent.click(gemini.getByRole("button", { name: "Save" }));
    expect(save).toHaveBeenCalledWith("Gemini", 70, "USD");
    await waitFor(() => expect(gemini.queryByLabelText("Amount")).toBeNull());
  });

  it("keeps what was typed when a balance cannot be saved", async () => {
    const usage = await renderPhone();
    vi.spyOn(usage, "setPrefilledBalance").mockRejectedValue(new Error("offline"));
    const gemini = providerCard("Gemini");
    fireEvent.click(gemini.getByRole("button", { name: "Enter a balance" }));
    fireEvent.change(gemini.getByLabelText("Amount"), { target: { value: "70" } });
    fireEvent.click(gemini.getByRole("button", { name: "Save" }));
    expect(await gemini.findByRole("alert")).toHaveTextContent("Could not save the balance");
    expect(gemini.getByLabelText("Amount")).toHaveValue("70");
  });

  it("says an unlimited balance is unlimited instead of asking for it", async () => {
    await renderPhone({
      balances: [{ kind: "llm", provider: "OpenRouter", relay: true, remaining: null, status: "ok", unlimited: true }],
    });
    expect(providerCard("OpenRouter").getByText("Unlimited")).toBeVisible();
    expect(providerCard("OpenRouter").queryByRole("button", { name: "Enter a balance" })).toBeNull();
  });

  it("does not ask for balances until the providers have answered", async () => {
    vi.spyOn(getPlatform().usage, "balances").mockReturnValue(new Promise(() => {}));
    vi.spyOn(getPlatform().usage, "summary").mockImplementation(createUsagePreviewPlatform().summary);
    await act(async () => {
      render(
        <I18nProvider language="en">
          <UsageCostPanel initialRange="today" phoneLayout />
        </I18nProvider>,
      );
    });
    expect(section("Balances").getByRole("status")).toHaveTextContent("Checking balances");
    expect(screen.queryByRole("button", { name: "Enter a balance" })).toBeNull();
  });

  it("opens an API's price under it, says where the cost comes from, and saves the price", async () => {
    const usage = await renderPhone();
    const save = vi.spyOn(usage, "setPrice").mockResolvedValue({ userPrices: {} });
    const api = screen.getByRole("button", { name: /^deepseek-chat/ });
    expect(api).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(api);
    const card = within(api.closest("li") as HTMLElement);
    expect(card.getByText(/From the public price table · Converted; billed as \$0\.02/)).toBeVisible();
    fireEvent.change(card.getByLabelText("Input / 1M tokens"), { target: { value: "2" } });
    fireEvent.click(card.getByRole("button", { name: "Save" }));
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ model: "deepseek-chat" }), {
      cached_input: undefined,
      currency: "USD",
      input: 2,
      output: undefined,
    });
    await waitFor(() => expect(api).toHaveAttribute("aria-expanded", "false"));
  });

  it("keeps the price form open and says so when the price cannot be saved", async () => {
    const usage = await renderPhone();
    vi.spyOn(usage, "setPrice").mockRejectedValue(new Error("offline"));
    const api = screen.getByRole("button", { name: /^deepseek-chat/ });
    fireEvent.click(api);
    const card = within(api.closest("li") as HTMLElement);
    fireEvent.change(card.getByLabelText("Input / 1M tokens"), { target: { value: "2" } });
    fireEvent.click(card.getByRole("button", { name: "Save" }));
    expect(await card.findByRole("alert")).toHaveTextContent("Could not save the price");
    expect(card.getByLabelText("Input / 1M tokens")).toHaveValue("2");
  });

  it("folds a long list of features behind a button", async () => {
    const features = Array.from({ length: 9 }, (_, index) => ({
      feature: `plugin-${index}`,
      requests: 1,
      totals: [{ cost: 9 - index, currency: "CNY" }],
      unpricedRequests: 0,
    }));
    await renderPhone({ summary: { features } });
    const costs = section("Cost by feature");
    expect(costs.getAllByRole("listitem")).toHaveLength(5);
    fireEvent.click(costs.getByRole("button", { name: "Show all 9" }));
    expect(costs.getAllByRole("listitem")).toHaveLength(9);
    fireEvent.click(costs.getByRole("button", { name: "Show less" }));
    expect(costs.getAllByRole("listitem")).toHaveLength(5);
  });

  it("names the cast in a chat and leaves the account's balances out", async () => {
    await renderPhone({ summary: { castLabel: "Mika" } }, true);
    expect(screen.getByText("Mika")).toBeVisible();
    expect(screen.queryByRole("combobox", { name: "Usage scope" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Balances" })).toBeNull();
  });
});
