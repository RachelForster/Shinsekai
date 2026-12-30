import type { ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect } from "vitest";

import type { Character } from "../../../entities/config/types";
import { useCharacterPageController } from "../../../features/character-editor/controllers/useCharacterPageController";
import { useCharacterPersonalityController } from "../../../features/character-editor/controllers/useCharacterPersonalityController";
import { useCharacterSpritesController } from "../../../features/character-editor/controllers/useCharacterSpritesController";
import { useCharacterVoiceReferencesController } from "../../../features/character-editor/controllers/useCharacterVoiceReferencesController";
import { I18nProvider } from "../../../shared/i18n";
import { ToastProvider } from "../../../shared/ui";

export const CROP = { x: 0.2, y: 0.3, zoom: 2 };

function usePage() {
  const ctx = useCharacterPageController();
  return {
    ctx,
    personality: useCharacterPersonalityController(ctx),
    sprites: useCharacterSpritesController(ctx),
    voiceReferences: useCharacterVoiceReferencesController(ctx),
  };
}

function createClient() {
  return new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });
}

/** The character page without its markup, with a character open. */
export async function renderCharacterPage(name = "Mika", client = createClient()) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <I18nProvider language="en">{children}</I18nProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
  const { result, unmount } = renderHook(usePage, { wrapper });
  const open = async (target: string) => {
    act(() => result.current.ctx.selectExistingCharacter(target));
    await waitFor(() => expect(result.current.ctx.draft.name).toBe(target));
  };
  await waitFor(() => expect(result.current.ctx.data.length).toBeGreaterThan(0));
  await open(name);
  return {
    /** Deletes characters from the batch dialog, and answers with the keys of the deleted ones. */
    batchDelete: async (targets: Character[]) =>
      result.current.ctx.batchDeleteCharacters?.(targets, {
        onProgress: () => undefined,
        signal: new AbortController().signal,
      }),
    get ctx() {
      return result.current.ctx;
    },
    /** What the page's character list holds for a character. */
    listed: (target: string) => client.getQueryData<Character[]>(["characters"])?.find((item) => item.name === target),
    open,
    /** Leaves the page and opens it once more in the same app, with the same character open. */
    openAgain: async () => {
      unmount();
      return renderCharacterPage(name, client);
    },
    get personality() {
      return result.current.personality;
    },
    /** Loads the character list anew, also while the page is closed. */
    reloadList: () => act(() => client.refetchQueries({ queryKey: ["characters"] })),
    /** Saves a crop of the first sprite from the open crop dialog. */
    saveCrop: () =>
      act(() => {
        const { ctx, sprites } = result.current;
        const [first, ...others] = structuredClone(ctx.draft.sprites);
        sprites.handleSavePortraitCrop({ ...ctx.draft, sprites: [{ ...first, portrait_crop: CROP }, ...others] });
      }),
    get sprites() {
      return result.current.sprites;
    },
    type: (setting: string) => act(() => result.current.ctx.updateField("character_setting", setting)),
    unmount,
    get voiceReferences() {
      return result.current.voiceReferences;
    },
  };
}

export type RenderedCharacterPage = Awaited<ReturnType<typeof renderCharacterPage>>;

/** Longer than the pause after which typed text is saved. */
export async function waitForAutosave() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 750)));
}
