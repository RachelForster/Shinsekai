import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiAssistantsPanel, pageSection } from "../../../features/api-settings/sections/ApiAssistantsPanel";
import type { Subscription } from "../../../modules/subscription-usage";
import { I18nProvider } from "../../../shared/i18n";
import { subscriptionEnMessages as messages } from "../../../shared/i18n/messages/en/subscription";

const mocks = vi.hoisted(() => ({
  getPlatform: vi.fn(),
  hidden: false,
  openExternal: vi.fn(),
  remote: false,
  target: "desktop",
}));
vi.mock("../../../shared/platform/platform", () => ({ getPlatform: mocks.getPlatform }));
vi.mock("../../../entities/files/repository", () => ({ openExternal: mocks.openExternal }));
vi.mock("../../../shared/platform/runtimeTarget", async (original) => ({
  ...(await original<typeof import("../../../shared/platform/runtimeTarget")>()),
  getRuntimeTarget: () => mocks.target,
  isDesktopOnlyFeaturesHidden: () => mocks.hidden,
  isRemotePcActive: () => mocks.remote,
}));

function program(kind: string, values: Partial<Subscription> = {}): Subscription {
  return {
    kind,
    installed: true,
    login: "yes",
    plan: "Pro",
    limits: [],
    balances: [],
    credits: "",
    version: "1.0",
    problem: "",
    checkedAt: 1,
    ...values,
  };
}

let items: Subscription[];
const answer = async () => ({ subscriptions: items });
const api = {
  listSubscriptions: vi.fn(answer),
  refreshSubscriptions: vi.fn(answer),
  signInSubscription: vi.fn(answer),
  signOutSubscription: vi.fn(answer),
};

async function open() {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <I18nProvider language="en">
        <ApiAssistantsPanel id="api-assistants" />
      </I18nProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(client.isFetching()).toBe(0));
}

const buttonsOf = (name: string) =>
  within(screen.getByRole("region", { name }))
    .queryAllByRole("button")
    .map((button) => button.textContent || button.title);

describe("ApiAssistantsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(mocks, { hidden: false, remote: false, target: "desktop" });
    mocks.getPlatform.mockReturnValue({ agent: api });
    items = [program("claude"), program("codex", { login: "no" }), program("cursor", { installed: false })];
  });

  it("signs in, signs out and checks again at the computer", async () => {
    await open();
    expect(buttonsOf("Claude Code")).toEqual([messages["subscription.signOut.open"], messages["subscription.refresh"]]);
    fireEvent.click(screen.getByRole("button", { name: messages["subscription.signIn.open"] }));
    await waitFor(() => expect(api.signInSubscription).toHaveBeenCalledWith("codex"));
    fireEvent.click(screen.getByRole("button", { name: messages["subscription.signOut.open"] }));
    fireEvent.click(screen.getByRole("button", { name: messages["subscription.signOut.confirm"] }));
    await waitFor(() => expect(api.signOutSubscription).toHaveBeenCalledWith("claude"));
    fireEvent.click(screen.getByRole("button", { name: messages["subscription.refreshAll"] }));
    await waitFor(() => expect(api.refreshSubscriptions).toHaveBeenCalledWith(undefined));
  });

  it.each([{ remote: true }, { target: "mobile" }])("leaves the accounts alone from a phone (%o)", async (place) => {
    Object.assign(mocks, place);
    await open();
    expect(buttonsOf("Claude Code")).toEqual([messages["subscription.refresh"]]);
    expect(buttonsOf("Codex")).toEqual([messages["subscription.refresh"]]);
  });

  it("shows where to get a program that is missing", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: messages["subscription.settings.guide"] }));
    expect(mocks.openExternal).toHaveBeenCalledWith("https://cursor.com/cli");
  });

  it("looks again when the user comes back from signing in", async () => {
    items = [program("codex", { login: "no", signingIn: true })];
    await open();
    act(() => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(api.refreshSubscriptions).toHaveBeenCalledWith("codex"));
  });

  it("says when the computer does not answer", async () => {
    api.listSubscriptions.mockRejectedValueOnce(new Error("offline"));
    await open();
    expect(screen.getByRole("alert")).toHaveTextContent(messages["subscription.settings.failed"]);
  });

  it("is left out where there is no computer to ask", () => {
    expect(pageSection.isVisible?.({} as never)).toBe(true);
    mocks.hidden = true;
    expect(pageSection.isVisible?.({} as never)).toBe(false);
  });
});
