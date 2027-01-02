import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { vi } from "vitest";

import { OnboardingPage } from "../../../features/onboarding/OnboardingPage";
import { I18nProvider } from "../../../shared/i18n";
import { getPlatform, resetPlatformForModeSwitch } from "../../../shared/platform/platform";
import { saveRemoteBridgeConfig } from "../../../shared/platform/runtimeTarget";
import { sampleConfig } from "../../../shared/platform/sampleData";
import { ToastProvider } from "../../../shared/ui";

export const platform = getPlatform();
export const { config } = platform;
export const save = vi.spyOn(config, "saveApi");
export const fetchModels = vi.spyOn(config, "fetchLlmModels");

export const KEY = "sk-not-a-real-key";

export function openGuide(
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  wrapper?: (props: { children: ReactNode }) => JSX.Element,
) {
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <I18nProvider language="zh_CN">
          <MemoryRouter initialEntries={["/settings/onboarding"]}>
            <OnboardingPage />
          </MemoryRouter>
        </I18nProvider>
      </ToastProvider>
    </QueryClientProvider>,
    { wrapper },
  );
  return screen.findByLabelText("API Key");
}

/** The phone reaches a computer, or is on its own again. */
export function turnTo(computer: string) {
  saveRemoteBridgeConfig({
    mode: computer ? "remote-pc" : "standalone",
    transportType: "lan",
    url: computer ? `http://${computer}.test` : "",
  });
  resetPlatformForModeSwitch();
}

export const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
export const ownService = () => screen.findByRole("radio", { name: /我用别的服务/ });

export const stored = (provider: string, key: string, model: string, url: string) => ({
  ...structuredClone(sampleConfig),
  api_config: {
    ...structuredClone(sampleConfig.api_config),
    llm_api_key: { [provider]: key },
    llm_base_url: url,
    llm_base_urls: { [provider]: url },
    llm_model: { [provider]: model },
    llm_provider: provider,
  },
});
export const mine = stored("Deepseek", "phone-key", "deepseek-chat", "https://api.deepseek.com/v1");
export const theirs = stored("ChatGPT", "computer-key", "gpt-computer", "https://api.openai.com/v1");
