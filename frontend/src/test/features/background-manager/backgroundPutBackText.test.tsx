import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Background } from "../../../entities/config/types";
import { useBackgroundPageController } from "../../../features/background-manager/controllers/useBackgroundPageController";
import { createBackground } from "../../../features/background-manager/backgroundUtils";
import { I18nProvider } from "../../../shared/i18n";
import { ToastProvider } from "../../../shared/ui";

const repository = vi.hoisted(() => ({ listBackgrounds: vi.fn(), saveBackground: vi.fn() }));

vi.mock("../../../entities/background/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/background/repository")>()),
  ...repository,
}));

vi.mock("../../../features/media-auto-label/useVisionAvailability", () => ({ useVisionAvailability: () => true }));

let stored: Background[];

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>
        <I18nProvider language="en">{children}</I18nProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

const waitForAutosave = () => act(() => new Promise((resolve) => setTimeout(resolve, 750)));

beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
  stored = ["Rain", "Zap"].map((name) => ({ ...createBackground(), bg_tags: `Old ${name}`, id: `id-${name}`, name }));
  repository.listBackgrounds.mockImplementation(async () => structuredClone(stored));
  repository.saveBackground.mockImplementation(async (background: Background) => {
    stored = stored.map((item) => (item.id === background.id ? structuredClone(background) : item));
    return structuredClone(background);
  });
});

afterEach(cleanup);

it.each([
  ["before the group is left", true],
  ["after the group was left", false],
])("saves text that was put back during a slow save, when that save ends %s", async (_case, endsFirst) => {
  const { result } = renderHook(useBackgroundPageController, { wrapper });
  await waitFor(() => expect(result.current.data).toHaveLength(2));
  act(() => result.current.selectBackground("Rain"));
  await waitFor(() => expect(result.current.currentDraft.name).toBe("Rain"));

  const save = repository.saveBackground.getMockImplementation()!;
  let finishSave = () => {};
  repository.saveBackground.mockImplementationOnce(async (background: Background) => {
    await new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    return save(background);
  });
  act(() => result.current.updateField("bg_tags", "A mistake"));
  await waitForAutosave();
  act(() => result.current.updateField("bg_tags", "Old Rain"));
  let job = { release: () => {} };
  act(() => {
    job = result.current.beginSectionBusy("test");
  });

  if (endsFirst) await act(async () => finishSave());
  act(() => result.current.selectBackground("Zap"));
  await waitFor(() => expect(result.current.currentDraft.name).toBe("Zap"));
  if (!endsFirst) await act(async () => finishSave());
  act(() => job.release());
  await waitForAutosave();
  expect(stored[0].bg_tags).toBe("Old Rain");
});
