import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Background, Character, Effect } from "../../../entities/config/types";
import { BackgroundBatchManageDialog } from "../../../features/background-manager/BackgroundBatchManageDialog";
import { CharacterBatchManageDialog } from "../../../features/character-editor/CharacterBatchManageDialog";
import { EffectBatchManageDialog } from "../../../features/effect-manager/EffectBatchManageDialog";
import { I18nProvider } from "../../../shared/i18n";
import { PlatformRequestError } from "../../../shared/platform/errors";
import { ToastProvider } from "../../../shared/ui/Toast";

const mockOpenAssetFolder = vi.fn();

vi.mock("../../../entities/files/repository", () => ({
  openAssetFolder: (...args: unknown[]) => mockOpenAssetFolder(...args),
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
});
