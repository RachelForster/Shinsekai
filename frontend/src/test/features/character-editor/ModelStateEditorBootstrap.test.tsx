import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Character } from "../../../entities/config/types";
import type { AvatarSession } from "../../../modules/character-visual/contracts";
import l2dFormat from "../../../modules/character-visual/adapters/l2d/format";
import vrmFormat from "../../../modules/character-visual/adapters/vrm/format";
import { clearRegisteredAvatarFormats, registerAvatarFormat } from "../../../modules/character-visual/registry";
import { ModelStateEditor } from "../../../features/character-editor/ModelStateEditor";
import { I18nProvider } from "../../../shared/i18n";
import { sampleConfig } from "../../../shared/platform/sampleData";
import type { ShinsekaiPlatform } from "../../../shared/platform/types";

vi.mock("../../../shared/desktop/desktopApi", () => ({
  isTauriDesktop: () => false,
  pickDesktopNativePath: vi.fn(),
}));

describe("ModelStateEditor starter preset bootstrap", () => {
  const bootstrapModelStates = vi.fn();
  const beginBusy = vi.fn(() => ({ release: vi.fn(), settled: Promise.resolve() }));
  const modelUrl = vi.fn((_model: string, path: string) => `http://localhost/api/avatar/file?path=${path}`);
  const neutral = { parameters: {}, expressions: [], motion: "" };

  function renderEditor(initial: Character) {
    const onSaved = vi.fn();
    function Harness() {
      const [current, setCurrent] = useState(initial);
      return (
        <ModelStateEditor
          beginBusy={beginBusy}
          character={current}
          onChange={setCurrent}
          onSaved={(next) => {
            onSaved(next);
            setCurrent(next);
          }}
        />
      );
    }
    render(
      <I18nProvider language="en">
        <Harness />
      </I18nProvider>,
    );
    return { onSaved };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    window.__SHINSEKAI_IPC__ = {
      characters: {
        importModel: vi.fn(),
        importModelStates: vi.fn(),
        bootstrapModelStates,
        saveModelState: vi.fn(),
        deleteModelStates: vi.fn(),
      },
      files: { modelUrl },
    } as unknown as ShinsekaiPlatform;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => neutral })),
    );
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
  });

  afterEach(() => {
    cleanup();
    clearRegisteredAvatarFormats();
    delete window.__SHINSEKAI_IPC__;
    vi.unstubAllGlobals();
  });

  it("forwards live session fallback presets for parameter-only Live2D rigs", async () => {
    const suggested = [
      { tagKey: "neutral", state: neutral },
      { tagKey: "happy", state: { parameters: { ParamMouthForm: 1 }, expressions: [], motion: "" } },
    ];
    const session: AvatarSession<unknown, unknown> = {
      capabilities: l2dFormat.capabilities,
      controls: {},
      apply: vi.fn(async () => {}),
      readState: () => neutral,
      suggestDefaultStates: vi.fn(() => suggested),
      resize: vi.fn(),
      setMouthOpen: vi.fn(),
      dispose: vi.fn(),
    };
    registerAvatarFormat({
      ...l2dFormat,
      load: async () => ({ create: async () => session, Editor: () => null }),
    });
    const draft: Character = {
      ...structuredClone(sampleConfig.characters[0]),
      avatar_type: "l2d",
      avatars: { l2d: { model_path: "C:/models/haru.model3.json", sprites: [], emotion_tags: "" } },
    };
    const bootstrapped = structuredClone(draft);
    bootstrapped.avatars.l2d.sprites = [{ path: "C:/models/states/0.json" }, { path: "C:/models/states/1.json" }];
    bootstrapped.avatars.l2d.emotion_tags = "Sprite 1: Default\nSprite 2: Happy\n";
    bootstrapModelStates.mockResolvedValue(bootstrapped);

    const { onSaved } = renderEditor(draft);
    await waitFor(() => expect(screen.getByRole("button", { name: "Generate starter presets" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Generate starter presets" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(bootstrapped));
    expect(bootstrapModelStates).toHaveBeenCalledWith({
      name: draft.name,
      avatar_type: "l2d",
      model_path: "C:/models/haru.model3.json",
      fallback_states: [
        { state: neutral, tag_key: "neutral" },
        { state: { parameters: { ParamMouthForm: 1 }, expressions: [], motion: "" }, tag_key: "happy" },
      ],
    });
  });

  it("calls backend bootstrap without fallback_states when session does not suggest fallbacks", async () => {
    const session: AvatarSession<unknown, unknown> = {
      capabilities: vrmFormat.capabilities,
      controls: {},
      apply: vi.fn(async () => {}),
      readState: () => ({ expressions: {}, bones: {}, motion: "" }),
      resize: vi.fn(),
      setMouthOpen: vi.fn(),
      dispose: vi.fn(),
    };
    registerAvatarFormat({
      ...vrmFormat,
      load: async () => ({ create: async () => session, Editor: () => null }),
    });
    const draft: Character = {
      ...structuredClone(sampleConfig.characters[0]),
      avatar_type: "vrm",
      avatars: { vrm: { model_path: "C:/models/haru.vrm", sprites: [], emotion_tags: "" } },
    };
    bootstrapModelStates.mockResolvedValue(draft);

    renderEditor(draft);
    const button = screen.getByRole("button", { name: "Generate starter presets" });
    expect(button).toBeEnabled();
    fireEvent.click(button);

    await waitFor(() =>
      expect(bootstrapModelStates).toHaveBeenCalledWith({
        name: draft.name,
        avatar_type: "vrm",
        model_path: "C:/models/haru.vrm",
      }),
    );
  });
});
