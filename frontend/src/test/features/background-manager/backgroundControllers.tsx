import { Fragment, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect } from "vitest";

import type { Background } from "../../../entities/config/types";
import { useBackgroundBgmController } from "../../../features/background-manager/controllers/useBackgroundBgmController";
import { useBackgroundImagesController } from "../../../features/background-manager/controllers/useBackgroundImagesController";
import { useBackgroundInfoController } from "../../../features/background-manager/controllers/useBackgroundInfoController";
import { useBackgroundPageController } from "../../../features/background-manager/controllers/useBackgroundPageController";
import { numberedTags, tagContents } from "../../../shared/assets/assetText";
import { I18nProvider } from "../../../shared/i18n";
import { ToastProvider } from "../../../shared/ui";

export function backgroundGroup(name: string, pictures: string[], tracks: string[]): Background {
  return {
    bg_tags: numberedTags("场景", pictures),
    bgm_list: tracks.map((_, index) => `D:/${name}-${index + 1}.mp3`),
    bgm_tags: numberedTags("音乐", tracks),
    id: `id-${name}`,
    name,
    sprite_prefix: name.toLowerCase(),
    sprites: pictures.map((_, index) => ({ path: `D:/${name}-${index + 1}.png` })),
  };
}

export const imageTags = (group: Background) => tagContents(group.bg_tags, group.sprites.length);
export const trackTags = (group: Background) => tagContents(group.bgm_tags, group.bgm_list.length);

const createClient = () =>
  new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });

/**
 * Everything the page and its sections can do, without the screen: phone and desktop use the same controllers.
 * `Mode` can be `StrictMode`, as on the development server.
 */
export async function openBackgrounds(first?: string, client = createClient(), Mode = Fragment) {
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
      const page = useBackgroundPageController();
      return {
        bgm: useBackgroundBgmController(page),
        images: useBackgroundImagesController(page),
        info: useBackgroundInfoController(page),
        page,
      };
    },
    { wrapper },
  );
  const open = async (name: string) => {
    act(() => result.current.page.selectBackground(name));
    await waitFor(() => expect(result.current.page.currentDraft.name).toBe(name));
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
