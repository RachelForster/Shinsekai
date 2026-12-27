import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Effect } from "../../../entities/config/types";
import { useEffectPageController } from "../../../features/effect-manager/controllers/useEffectPageController";
import { createEffect } from "../../../features/effect-manager/effectDraft";
import { I18nProvider } from "../../../shared/i18n";
import { ToastProvider } from "../../../shared/ui";

const repository = vi.hoisted(() => ({ listEffects: vi.fn(), saveEffect: vi.fn() }));

vi.mock("../../../entities/effect/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/effect/repository")>()),
  ...repository,
}));

let stored: Effect[];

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
  stored = ["Rain", "Zap"].map((name) => ({ ...createEffect(), image_tags: `Old ${name}`, id: `id-${name}`, name }));
  repository.listEffects.mockImplementation(async () => structuredClone(stored));
  repository.saveEffect.mockImplementation(async (effect: Effect) => {
    stored = stored.map((item) => (item.id === effect.id ? structuredClone(effect) : item));
    return structuredClone(effect);
  });
});

afterEach(cleanup);

it.each([
  ["before the scheme is left", true],
  ["after the scheme was left", false],
])("saves text that was put back during a slow save, when that save ends %s", async (_case, endsFirst) => {
  const { result } = renderHook(useEffectPageController, { wrapper });
  await waitFor(() => expect(result.current.data).toHaveLength(2));
  act(() => result.current.selectEffect("Rain"));
  await waitFor(() => expect(result.current.draft.name).toBe("Rain"));

  const save = repository.saveEffect.getMockImplementation()!;
  let finishSave = () => {};
  repository.saveEffect.mockImplementationOnce(async (effect: Effect) => {
    await new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    return save(effect);
  });
  act(() => result.current.updateField("image_tags", "A mistake"));
  await waitForAutosave();
  act(() => result.current.updateField("image_tags", "Old Rain"));
  let job = { release: () => {} };
  act(() => {
    job = result.current.beginSectionBusy("test");
  });

  if (endsFirst) await act(async () => finishSave());
  act(() => result.current.selectEffect("Zap"));
  await waitFor(() => expect(result.current.draft.name).toBe("Zap"));
  if (!endsFirst) await act(async () => finishSave());
  act(() => job.release());
  await waitForAutosave();
  expect(stored[0].image_tags).toBe("Old Rain");
});
