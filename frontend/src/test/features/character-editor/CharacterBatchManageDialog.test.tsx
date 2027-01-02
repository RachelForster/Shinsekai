import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Background, Character, Effect } from "../../../entities/config/types";
import { BackgroundBatchManageDialog } from "../../../features/background-manager/BackgroundBatchManageDialog";
import { CharacterBatchManageDialog } from "../../../features/character-editor/CharacterBatchManageDialog";
import { subscribeCharacterLockChanged } from "../../../features/character-editor/characterLockSync";
import { EffectBatchManageDialog } from "../../../features/effect-manager/EffectBatchManageDialog";
import { I18nProvider } from "../../../shared/i18n";
import { PlatformRequestError } from "../../../shared/platform/errors";
import { ToastProvider } from "../../../shared/ui/Toast";

const mockOpenAssetFolder = vi.fn();
const mockDeletionGuard = vi.fn();
const mockListDeletionLocks = vi.fn();

vi.mock("../../../entities/files/repository", () => ({
  openAssetFolder: (...args: unknown[]) => mockOpenAssetFolder(...args),
}));

vi.mock("../../../entities/character/repository", () => ({
  characterDeletionGuard: (...args: unknown[]) => mockDeletionGuard(...args),
  listCharacterDeletionLocks: (...args: unknown[]) => mockListDeletionLocks(...args),
}));

const sampleCharacter: Character = {
  avatar_type: "static",
  avatars: {},
  character_setting: "",
  color: "#5b8def",
  emotion_tags: "",
  gpt_model_path: "",
  id: "char-alice",
  name: "Alice",
  pronunciation_map: {},
  refer_audio_path: "",
  sovits_model_path: "",
  speech_speed: 1,
  speech_volume: 1,
  sprite_prefix: "alice",
  sprite_scale: 1,
  sprites: [{ path: "data/sprite/alice/a.png" }, { path: "data/sprite/alice/b.png" }],
  voice_references: [
    {
      emotion: "happy",
      id: "vr-1",
      lang: "en",
      path: "data/speech/alice/voice_refs/v1.wav",
      text: "Hi",
      trigger_tag: "happy",
    },
  ],
};

const sampleBackground: Background = {
  bg_tags: "",
  bgm_list: ["data/bgm/school/track.mp3"],
  bgm_tags: "",
  id: "bg-school",
  name: "School",
  sprite_prefix: "school",
  sprites: [
    { path: "data/backgrounds/school/1.png" },
    { path: "data/backgrounds/school/2.png" },
    { path: "data/backgrounds/school/3.png" },
  ],
};

const sampleEffect: Effect = {
  ambient_audio_list: [],
  ambient_layers: [],
  ambient_list: ["data/effects/Rain/ambient/loop.webm"],
  ambient_tags: "",
  audio_list: ["data/effects/Rain/audio/drop.wav", "data/effects/Rain/audio/thunder.wav"],
  audio_tags: "",
  color: "#22a06b",
  id: "fx-rain",
  image_audio_list: [],
  image_list: [],
  image_tags: "",
  name: "Rain",
  prompt_text: "",
};

describe("Batch manage folder shortcuts", () => {
  beforeEach(() => {
    mockOpenAssetFolder.mockReset();
    mockDeletionGuard.mockReset();
    mockListDeletionLocks.mockReset();
    mockListDeletionLocks.mockImplementation(async (ids: readonly string[]) =>
      Object.fromEntries(ids.map((id) => [id, false])),
    );
    mockDeletionGuard.mockImplementation(async (_id: string, action: string) => ({
      locked: action === "lock",
      ok: true,
    }));
  });

  it("opens sprite and voice_refs folders from CharacterBatchManageDialog without selecting the row", async () => {
    mockOpenAssetFolder
      .mockResolvedValueOnce({ path: "/project/data/sprite/alice" })
      .mockResolvedValueOnce({ path: "/project/data/speech/alice/voice_refs" });

    render(
      <I18nProvider language="en">
        <ToastProvider>
          <CharacterBatchManageDialog
            characters={[sampleCharacter]}
            onBatchDelete={vi.fn().mockResolvedValue([])}
            onBatchExport={vi.fn().mockResolvedValue(undefined)}
            onClose={vi.fn()}
            open
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const spritesButton = screen.getByRole("button", { name: 'Open Sprites folder for "Alice"' });
    fireEvent.click(spritesButton);

    await waitFor(() =>
      expect(mockOpenAssetFolder).toHaveBeenCalledWith({
        category: "sprites",
        entityType: "character",
        id: "char-alice",
        name: "Alice",
      }),
    );
    expect(await screen.findByText("/project/data/sprite/alice")).toBeTruthy();

    const voiceButton = screen.getByRole("button", { name: 'Open Voice refs folder for "Alice"' });
    fireEvent.click(voiceButton);

    await waitFor(() =>
      expect(mockOpenAssetFolder).toHaveBeenCalledWith({
        category: "voice_refs",
        entityType: "character",
        id: "char-alice",
        name: "Alice",
      }),
    );
    expect(await screen.findByText("/project/data/speech/alice/voice_refs")).toBeTruthy();

    const checkbox = screen.getByRole("checkbox", { name: 'Select "Alice"' }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
  });

  it("surfaces localized error toast when opening local folder fails", async () => {
    mockOpenAssetFolder.mockRejectedValueOnce(
      new PlatformRequestError("Local app required", 501, "local_app_required"),
    );

    render(
      <I18nProvider language="en">
        <ToastProvider>
          <CharacterBatchManageDialog
            characters={[sampleCharacter]}
            onBatchDelete={vi.fn().mockResolvedValue([])}
            onBatchExport={vi.fn().mockResolvedValue(undefined)}
            onClose={vi.fn()}
            open
          />
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: 'Open Sprites folder for "Alice"' }));

    expect(await screen.findByText("Could not open folder")).toBeTruthy();
    expect(
      await screen.findByText("This feature requires connecting to the local Shinsekai desktop app."),
    ).toBeTruthy();
  });

  it("opens background images and BGM folders from BackgroundBatchManageDialog", async () => {
    mockOpenAssetFolder.mockResolvedValue({ path: "/project/data/backgrounds/school" });

    render(
      <I18nProvider language="en">
        <ToastProvider>
          <BackgroundBatchManageDialog
            backgrounds={[sampleBackground]}
            onBatchDelete={vi.fn().mockResolvedValue([])}
            onBatchExport={vi.fn().mockResolvedValue(undefined)}
            onClose={vi.fn()}
            open
          />
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: 'Open Images folder for "School"' }));
    fireEvent.click(screen.getByRole("button", { name: 'Open BGM folder for "School"' }));

    await waitFor(() => {
      expect(mockOpenAssetFolder).toHaveBeenCalledWith({
        category: "images",
        entityType: "background",
        id: "bg-school",
        name: "School",
      });
      expect(mockOpenAssetFolder).toHaveBeenCalledWith({
        category: "bgm",
        entityType: "background",
        id: "bg-school",
        name: "School",
      });
    });
  });

  it("opens effect audio, images, and ambient folders from EffectBatchManageDialog", async () => {
    mockOpenAssetFolder.mockResolvedValue({ path: "/project/data/effects/Rain/audio" });

    render(
      <I18nProvider language="en">
        <ToastProvider>
          <EffectBatchManageDialog
            effects={[sampleEffect]}
            onBatchDelete={vi.fn().mockResolvedValue([])}
            onBatchExport={vi.fn().mockResolvedValue(undefined)}
            onClose={vi.fn()}
            open
          />
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: 'Open Audio folder for "Rain"' }));
    fireEvent.click(screen.getByRole("button", { name: 'Open Image FX folder for "Rain"' }));
    fireEvent.click(screen.getByRole("button", { name: 'Open Ambience folder for "Rain"' }));

    await waitFor(() => {
      expect(mockOpenAssetFolder).toHaveBeenCalledWith({
        category: "audio",
        entityType: "effect",
        id: "fx-rain",
        name: "Rain",
      });
      expect(mockOpenAssetFolder).toHaveBeenCalledWith({
        category: "images",
        entityType: "effect",
        id: "fx-rain",
        name: "Rain",
      });
      expect(mockOpenAssetFolder).toHaveBeenCalledWith({
        category: "ambient",
        entityType: "effect",
        id: "fx-rain",
        name: "Rain",
      });
    });
  });

  it("toggles per-row locks without selecting the row, skips locked rows on batch delete, and syncs lock updates", async () => {
    const selfPersona: Character = {
      ...sampleCharacter,
      id: "__self__",
      is_builtin: true,
      name: "自设",
      sprite_prefix: "__self__",
      sprites: [],
      voice_references: [],
    };
    const lockStore = new Map<string, boolean>([
      ["char-alice", false],
      ["__self__", true],
    ]);
    mockListDeletionLocks.mockImplementation(async (ids: readonly string[]) =>
      Object.fromEntries(ids.map((id) => [id, lockStore.get(id) ?? false])),
    );
    mockDeletionGuard.mockImplementation(async (id: string, action: string) => {
      const next = action === "lock";
      lockStore.set(id, next);
      return { locked: next, ok: true };
    });

    const onBatchDelete = vi.fn().mockResolvedValue(["char-alice"]);
    const onBatchExport = vi.fn().mockResolvedValue(undefined);
    const lockEvents: Array<[string, boolean]> = [];
    const unsubscribe = subscribeCharacterLockChanged((id, locked) => lockEvents.push([id, locked]));

    try {
      render(
        <I18nProvider language="en">
          <ToastProvider>
            <CharacterBatchManageDialog
              characters={[selfPersona, sampleCharacter]}
              onBatchDelete={onBatchDelete}
              onBatchExport={onBatchExport}
              onClose={vi.fn()}
              open
            />
          </ToastProvider>
        </I18nProvider>,
      );

      const aliceLockBtn = await screen.findByRole("button", { name: 'Lock "Alice" against deletion' });
      const selfUnlockBtn = await screen.findByRole("button", { name: '"自设" is locked. Click to unlock' });
      expect(aliceLockBtn).toHaveAttribute("aria-pressed", "false");
      expect(selfUnlockBtn).toHaveAttribute("aria-pressed", "true");

      // Lock Alice from the batch dialog row; row checkbox remains unchecked.
      fireEvent.click(aliceLockBtn);
      await screen.findByRole("button", { name: '"Alice" is locked. Click to unlock' });
      expect(lockEvents).toEqual([["char-alice", true]]);
      expect((screen.getByRole("checkbox", { name: 'Select "Alice"' }) as HTMLInputElement).checked).toBe(false);

      // Select all rows: both are locked, so export has 2 and delete has 0 with protection notice.
      fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
      expect(screen.getByRole("button", { name: "Export (2)" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Delete (0)" })).toBeDisabled();
      expect(
        screen.getByText("2 selected locked character(s) are protected: included in export, skipped on delete."),
      ).toBeTruthy();

      // Unlock Alice in place: Delete updates to (1) while locked Self stays skipped.
      fireEvent.click(screen.getByRole("button", { name: '"Alice" is locked. Click to unlock' }));
      await screen.findByRole("button", { name: 'Lock "Alice" against deletion' });
      expect(lockEvents).toEqual([
        ["char-alice", true],
        ["char-alice", false],
      ]);
      expect(screen.getByRole("button", { name: "Delete (1)" })).toBeEnabled();

      // Confirm batch delete passes only unlocked Alice.
      fireEvent.click(screen.getByRole("button", { name: "Delete (1)" }));
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
      await waitFor(() => expect(onBatchDelete).toHaveBeenCalledWith([sampleCharacter], expect.anything()));
    } finally {
      unsubscribe();
    }
  });

  it("does not tick an unlocked self persona with select all", async () => {
    const selfPersona: Character = { ...sampleCharacter, id: "__self__", name: "自设" };
    render(
      <I18nProvider language="en">
        <ToastProvider>
          <CharacterBatchManageDialog
            characters={[selfPersona, sampleCharacter]}
            onBatchDelete={vi.fn().mockResolvedValue([])}
            onBatchExport={vi.fn().mockResolvedValue([])}
            onClose={vi.fn()}
            open
          />
        </ToastProvider>
      </I18nProvider>,
    );
    await screen.findByRole("button", { name: 'Lock "Alice" against deletion' });

    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete (1)" }));
    expect(screen.getByRole("dialog", { name: /^Delete 1 / })).toHaveTextContent("Alice");
  });

  it("keeps deletion disabled when lock statuses fail to load and retries when clicking a lock button", async () => {
    mockListDeletionLocks.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ "char-alice": false });

    render(
      <I18nProvider language="en">
        <ToastProvider>
          <CharacterBatchManageDialog
            characters={[sampleCharacter]}
            onBatchDelete={vi.fn().mockResolvedValue([])}
            onBatchExport={vi.fn().mockResolvedValue(undefined)}
            onClose={vi.fn()}
            open
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const failedLockBtn = await screen.findByRole("button", {
      name: 'Could not update lock for "Alice". Click to retry',
    });
    fireEvent.click(screen.getByRole("checkbox", { name: 'Select "Alice"' }));
    expect(screen.getByRole("button", { name: "Delete (0)" })).toBeDisabled();
    expect(
      screen.getByText(
        "Could not load lock status, so batch deletion is paused to avoid accidental removal. Click a lock icon to retry.",
      ),
    ).toBeTruthy();

    fireEvent.click(failedLockBtn);
    await screen.findByRole("button", { name: 'Lock "Alice" against deletion' });
    expect(screen.getByRole("button", { name: "Delete (1)" })).toBeEnabled();
  });
});
