import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { AvatarSession } from "../../../modules/character-visual/contracts";
import l2dFormat from "../../../modules/character-visual/adapters/l2d/format";
import { clearRegisteredAvatarFormats, registerAvatarFormat } from "../../../modules/character-visual/registry";
import { ModelStateEditor } from "../../../features/character-editor/ModelStateEditor";
import { I18nProvider } from "../../../shared/i18n";
import { sampleConfig } from "../../../shared/platform/sampleData";
import type { ShinsekaiPlatform } from "../../../shared/platform/types";

afterEach(() => {
  cleanup();
  clearRegisteredAvatarFormats();
  delete window.__SHINSEKAI_IPC__;
  vi.unstubAllGlobals();
});

describe("MMD motion generation", () => {
  it("previews generated MMD bytes temporarily and only saves after confirmation", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    const session: AvatarSession<unknown, unknown> = {
      capabilities: l2dFormat.capabilities,
      controls: {},
      apply: vi.fn(async (next) => {
        state = next;
      }),
      readState: () => state,
      resize: vi.fn(),
      setMouthOpen: vi.fn(),
      dispose: vi.fn(),
    };
    registerAvatarFormat({
      ...l2dFormat,
      id: "mmd",
      label: "MMD / PMX",
      load: async () => ({ create: async () => session, Editor: () => null }),
    });
    const character = structuredClone(sampleConfig.characters[0]);
    character.avatar_type = "mmd";
    character.avatars = { mmd: { model_path: "C:/models/madoka.pmx", sprites: [], emotion_tags: "" } };
    let state: unknown = {
      morphs: {},
      mouthMorph: "",
      blinkMorph: "",
      camera: { yaw: 0, pitch: 0, zoom: 1, panX: 0, panY: 0 },
    };
    const initial = structuredClone(state as Record<string, unknown>);
    const faceCamera = { yaw: 0, pitch: 0, zoom: 2, panX: 0, panY: 0.07 };
    const previewMmdMotion = vi.fn();
    const saveMmdMotion = vi.fn();
    window.__SHINSEKAI_IPC__ = {
      characters: { previewMmdMotion, saveMmdMotion },
      files: { modelUrl: vi.fn(() => "/model") },
    } as unknown as ShinsekaiPlatform;
    previewMmdMotion.mockResolvedValue({
      plan: { action: "wave", expression: "smile", intensity: 0.8, duration_frames: 90 },
      setting_digest: "a".repeat(64),
      vmd_base64: "AA==",
    });
    saveMmdMotion.mockResolvedValue(character);
    class PreviewURL extends URL {
      static createObjectURL = vi.fn(() => "blob:preview");
      static revokeObjectURL = vi.fn();
    }
    vi.stubGlobal("URL", PreviewURL);
    const onSaved = vi.fn();
    render(
      <I18nProvider language="en">
        <ModelStateEditor
          character={character}
          onChange={vi.fn()}
          onSaved={onSaved}
          beginBusy={vi.fn(() => ({ release: vi.fn(), settled: Promise.resolve() }))}
        />
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Generate MMD motion from prompt" }));
    await waitFor(() =>
      expect(session.apply).toHaveBeenCalledWith({ ...initial, camera: faceCamera }, "edit", expect.any(AbortSignal)),
    );
    fireEvent.click(screen.getByRole("button", { name: "View full body" }));
    await waitFor(() => expect(session.apply).toHaveBeenCalledWith(initial, "edit", expect.any(AbortSignal)));
    fireEvent.click(screen.getByRole("button", { name: "View face" }));
    await waitFor(() =>
      expect(session.apply).toHaveBeenCalledWith({ ...initial, camera: faceCamera }, "edit", expect.any(AbortSignal)),
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Motion prompt" }), {
      target: { value: "wave goodbye and smile" },
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Generate and preview" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Generate and preview" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save motion preset" })).toBeEnabled());
    expect(previewMmdMotion).toHaveBeenCalledWith({
      name: character.name,
      model_path: "C:/models/madoka.pmx",
      prompt: "wave goodbye and smile",
    });
    expect(screen.getByRole("status")).toHaveTextContent("Wave + Smile");
    expect(session.apply).toHaveBeenCalledWith(
      { ...initial, camera: faceCamera, motion: "preview-1.vmd", motionBase: "resting" },
      "play",
      expect.any(AbortSignal),
    );
    fireEvent.click(screen.getByRole("button", { name: "View full body" }));
    await waitFor(() =>
      expect(session.apply).toHaveBeenCalledWith(
        { ...initial, motion: "preview-1.vmd", motionBase: "resting" },
        "play",
        expect.any(AbortSignal),
      ),
    );
    expect(saveMmdMotion).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save motion preset" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(character));
    expect(saveMmdMotion).toHaveBeenCalledWith({
      name: character.name,
      model_path: "C:/models/madoka.pmx",
      plan: { action: "wave", expression: "smile", intensity: 0.8, duration_frames: 90 },
      setting_digest: "a".repeat(64),
      state: initial,
      tag: "wave goodbye and smile",
    });
  });
});
