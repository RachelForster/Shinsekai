import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import type { ApiConfig } from "../../../../entities/config/types";
import { useApiSettingsPageController } from "../../../../features/api-settings/controllers/useApiSettingsPageController";
import { AppStateProvider } from "../../../../shared/app-state/AppState";
import { I18nProvider } from "../../../../shared/i18n";
import { sampleConfig } from "../../../../shared/platform/sampleData";
import { ToastProvider } from "../../../../shared/ui";

const mocks = vi.hoisted(() => ({ getAppConfig: vi.fn(), saveApiConfig: vi.fn(), saveSystemConfig: vi.fn() }));

vi.mock("../../../../entities/config/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../entities/config/repository")>()),
  ...mocks,
}));
vi.mock("../../../../features/chat-startup/useChatLaunchGuard", () => ({
  useChatLaunchGuard: () => ({ runtimeLaunchDisabled: false }),
}));

describe("useApiSettingsPageController", () => {
  it("shows what is stored after a save that got only halfway, and keeps what was not stored in the form", async () => {
    const config = {
      ...sampleConfig,
      api_config: {
        ...sampleConfig.api_config,
        llm_api_key: { Deepseek: "sk-test" },
        llm_model: { Deepseek: "deepseek-chat" },
        tts_provider: "none",
      },
    };
    mocks.getAppConfig.mockResolvedValue(config);
    mocks.saveApiConfig.mockImplementation(async (api: ApiConfig) => structuredClone(api));
    mocks.saveSystemConfig.mockRejectedValue(new Error("disk full"));
    // As in the app: what was loaded once is not asked for again when the page is opened a second time.
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <ToastProvider>
          <AppStateProvider>
            <I18nProvider language="en">{children}</I18nProvider>
          </AppStateProvider>
        </ToastProvider>
      </QueryClientProvider>
    );
    const open = () => renderHook(useApiSettingsPageController, { wrapper });

    const page = open();
    await waitFor(() => expect(page.result.current.ctx).not.toBeNull());
    act(() => {
      page.result.current.ctx!.updateDraft({ llm_model: { Deepseek: "made-up-model" } });
      page.result.current.ctx!.updateSystemDraft({ live_room_id: "made-up-room" });
    });
    act(() => page.result.current.ctx!.handleSave());
    expect(await screen.findByText("disk full")).toBeInTheDocument();
    expect(page.result.current.ctx!.draft.llm_model).toEqual({ Deepseek: "made-up-model" });
    expect(page.result.current.ctx!.systemDraft.live_room_id).toBe("made-up-room");
    page.unmount();

    const again = open();
    await waitFor(() => expect(again.result.current.ctx).not.toBeNull());
    expect(again.result.current.ctx!.draft.llm_model).toEqual({ Deepseek: "made-up-model" });
    expect(again.result.current.ctx!.systemDraft.live_room_id).toBe(sampleConfig.system_config.live_room_id);
  });
});
