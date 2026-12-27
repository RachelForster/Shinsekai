import { Fragment, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect } from "vitest";

import { useEffectAmbientController } from "../../../features/effect-manager/controllers/useEffectAmbientController";
import { useEffectAudioController } from "../../../features/effect-manager/controllers/useEffectAudioController";
import { useEffectImagesController } from "../../../features/effect-manager/controllers/useEffectImagesController";
import { useEffectPageController } from "../../../features/effect-manager/controllers/useEffectPageController";
import { I18nProvider } from "../../../shared/i18n";
import { ToastProvider } from "../../../shared/ui";

const createClient = () =>
  new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });

/**
 * Everything the page and its sections can do, without the screen: phone and desktop use the same controllers.
 * `Mode` can be `StrictMode`, as on the development server.
 */
export async function openEffects(first?: string, client = createClient(), Mode = Fragment) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Mode>
      <QueryClientProvider client={client}>
        <ToastProvider>
          <I18nProvider language="en">{children}</I18nProvider>
        </ToastProvider>
      </QueryClientProvider>
    </Mode>
  );
  const { result, unmount } = renderHook(
    () => {
      const page = useEffectPageController();
      return {
        ambient: useEffectAmbientController(page),
        audio: useEffectAudioController(page),
        images: useEffectImagesController(page),
        page,
      };
    },
    { wrapper },
  );
  const open = async (name: string) => {
    act(() => result.current.page.selectEffect(name));
    await waitFor(() => expect(result.current.page.draft.name).toBe(name));
  };
  await waitFor(() => expect(result.current.page.isLoading).toBe(false));
  if (first) {
    await open(first);
  }
  return { client, leave: unmount, open, result };
}

/** Longer than the automatic save waits after an edit. */
export const waitForAutosave = () => act(() => new Promise((resolve) => setTimeout(resolve, 750)));
/** Lets everything that has just been answered reach the page. */
export const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
