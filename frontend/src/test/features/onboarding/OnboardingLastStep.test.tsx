import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { OnboardingPage } from "../../../features/onboarding/OnboardingPage";
import { I18nProvider } from "../../../shared/i18n";
import { getPlatform } from "../../../shared/platform/platform";
import { sampleConfig } from "../../../shared/platform/sampleData";
import type { Character, PluginManifest } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

const { characters, config, plugins } = getPlatform();
const person = (name: string): Character => ({
  ...structuredClone(sampleConfig.characters[0]),
  id: name,
  name,
  sprites: [],
});
const heartbeat = {
  author: "Preview",
  description: "Installed plugin",
  directory: "plugins/shinsekai_heartbeat",
  enabled: true,
  entry: "plugins.shinsekai_heartbeat.plugin:HeartbeatCompanionPlugin",
  id: "shinsekai_heartbeat",
  loaded: true,
  permissions: ["settings"],
  settingsPages: ["Plugin settings"],
  slots: ["settings-extension"],
  title: "Heartbeat Companion",
  toolsTabs: [],
} as unknown as PluginManifest;

/** Stands in for the plugin page, which leads back with whatever it was given. */
function PluginSettings() {
  const { returnTo } = useLocation().state as { returnTo: { pathname: string; state: unknown } };
  const navigate = useNavigate();
  return (
    <button onClick={() => navigate(returnTo.pathname, { state: returnTo.state })} type="button">
      Leave the settings
    </button>
  );
}

async function openLastStep() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nProvider language="en">
        <MemoryRouter initialEntries={["/onboarding"]}>
          <ToastProvider>
            <Routes>
              <Route element={<OnboardingPage />} path="/onboarding" />
              <Route element={<PluginSettings />} path="/settings/plugins" />
            </Routes>
          </ToastProvider>
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Say hello" }));
}

const box = () => screen.findByRole("textbox", { name: "First message" });

describe("the guide's last step", () => {
  beforeEach(() => {
    localStorage.clear();
    const connected = structuredClone(sampleConfig);
    connected.api_config.llm_provider = "Deepseek";
    connected.api_config.llm_api_key = { Deepseek: "sk-test" };
    connected.api_config.llm_model = { Deepseek: "deepseek-chat" };
    vi.spyOn(config, "get").mockResolvedValue(connected);
    vi.spyOn(characters, "list").mockResolvedValue([person("Alice"), person("Nanami")]);
    vi.spyOn(plugins, "list").mockResolvedValue([heartbeat]);
    vi.spyOn(plugins, "catalog").mockResolvedValue([]);
  });

  async function pickAndType() {
    await openLastStep();
    fireEvent.click(await screen.findByRole("radio", { name: "Nanami" }));
    fireEvent.change(await box(), { target: { value: "Good evening" } });
  }

  async function expectKept() {
    expect(await box()).toHaveValue("Good evening");
    expect(screen.getByRole("heading", { name: "Say something to Nanami" })).toBeInTheDocument();
  }

  it("keeps the character and the sentence while the extras are open", async () => {
    await pickAndType();
    fireEvent.click(screen.getByRole("button", { name: "Open Backgrounds" }));
    expect(screen.queryByRole("textbox", { name: "First message" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Back" }));
    await expectKept();
  });

  it("brings them along to a plugin's settings and back", async () => {
    await pickAndType();
    fireEvent.click(screen.getByRole("button", { name: "Open Plugins" }));
    fireEvent.click(await screen.findByRole("button", { name: "Configure" }));
    fireEvent.click(await screen.findByRole("button", { name: "Leave the settings" }));
    fireEvent.click(await screen.findByRole("button", { name: "Back" }));
    await expectKept();
  });

  it("does not call a list of characters empty that could not be read", async () => {
    const list = vi.spyOn(characters, "list").mockRejectedValue(new Error("disk asleep"));
    await openLastStep();
    expect(await screen.findByText(/disk asleep/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "No characters yet" })).toBeNull();
    list.mockResolvedValue([]);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { name: "No characters yet" })).toBeInTheDocument();
  });
});
