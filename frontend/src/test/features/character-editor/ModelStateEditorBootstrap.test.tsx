import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Character } from "../../../entities/config/types";
import type { AvatarSession } from "../../../modules/character-visual/contracts";
import l2dFormat from "../../../modules/character-visual/adapters/l2d/format";
import vrmFormat from "../../../modules/character-visual/adapters/vrm/format";
import { clearRegisteredAvatarFormats, registerAvatarFormat } from "../../../modules/character-visual/registry";
import { ModelStateEditor } from "../../../features/character-editor/ModelStateEditor";
import { I18nProvider } from "../../../shared/i18n";
import { createBrowserPreviewPlatform } from "../../../shared/platform/browserPreviewPlatform";
import { PlatformRequestError } from "../../../shared/platform/errors";
import * as runtimeTarget from "../../../shared/platform/runtimeTarget";
import { sampleConfig } from "../../../shared/platform/sampleData";
import type { ShinsekaiPlatform } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

vi.mock("../../../shared/desktop/desktopApi", async (original) => ({
  ...(await original<typeof import("../../../shared/desktop/desktopApi")>()),
  isTauriDesktop: () => false,
  pickDesktopNativePath: vi.fn(),
}));

describe("ModelStateEditor starter preset bootstrap", () => {
  const bootstrapModelStates = vi.fn();
  const importModel = vi.fn();
  const beginBusy = vi.fn(() => ({ release: vi.fn(), settled: Promise.resolve() }));
  const modelUrl = vi.fn((_model: string, path: string) => `http://localhost/api/avatar/file?path=${path}`);
  const neutral = { parameters: {}, expressions: [], motion: "" };

  function renderEditor(initial: Character, language: "en" | "zh_CN" | "ja" = "en") {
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
      <I18nProvider language={language}>
        <ToastProvider>
          <Harness />
        </ToastProvider>
      </I18nProvider>,
    );
    return { onSaved };
  }

  function registerVrm() {
    registerAvatarFormat({
      ...vrmFormat,
      load: async () => ({
        create: async () => ({
          capabilities: vrmFormat.capabilities,
          controls: {},
          apply: vi.fn(async () => {}),
          readState: () => ({ expressions: {}, bones: {}, motion: "" }),
          resize: vi.fn(),
          setMouthOpen: vi.fn(),
          dispose: vi.fn(),
        }),
        Editor: () => null,
      }),
    });
  }

  function vrmCharacter(presets: number): Character {
    return {
      ...structuredClone(sampleConfig.characters[0]),
      avatar_type: "vrm",
      avatars: {
        vrm: {
          model_path: "C:/models/haru.vrm",
          sprites: Array.from({ length: presets }, (_, i) => ({ path: `C:/models/states/${i}.json` })),
          emotion_tags: "",
        },
      },
    };
  }

  const generateButton = () => screen.getByRole("button", { name: "Generate starter presets" });

  beforeEach(() => {
    vi.clearAllMocks();
    window.__SHINSEKAI_IPC__ = {
      characters: {
        importModel,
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
    vi.restoreAllMocks();
    clearRegisteredAvatarFormats();
    delete window.__SHINSEKAI_IPC__;
    vi.unstubAllGlobals();
  });

  it("keeps Live2D preset bootstrap disabled until preview session is ready and forwards fallback presets", async () => {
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
    let resolveSession!: (value: AvatarSession<unknown, unknown>) => void;
    registerAvatarFormat({
      ...l2dFormat,
      load: async () => ({
        create: () =>
          new Promise<AvatarSession<unknown, unknown>>((resolve) => {
            resolveSession = resolve;
          }),
        Editor: () => null,
      }),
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
    const button = screen.getByRole("button", { name: "Generate starter presets" });
    // Before Live2D preview finishes loading, bootstrap stays disabled so empty fallback cannot be submitted.
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(bootstrapModelStates).not.toHaveBeenCalled();

    await waitFor(() => expect(resolveSession).toBeTypeOf("function"));
    resolveSession(session);
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);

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

  it("calls backend bootstrap without fallback_states and reports an error when no presets are generated", async () => {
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

    const { onSaved } = renderEditor(draft);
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
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("No starter presets could be detected for this model"),
    );
    expect(onSaved).not.toHaveBeenCalled();
  });

  it.each([
    ["how many presets were added", 1, 4, "Starter presets added: 3"],
    ["that nothing was missing", 4, 4, "The starter presets are already complete"],
  ])("says %s", async (_case, before, after, message) => {
    registerVrm();
    const draft = vrmCharacter(before);
    const result = vrmCharacter(after);
    bootstrapModelStates.mockResolvedValue(result);
    const { onSaved } = renderEditor(draft);

    fireEvent.click(generateButton());

    expect((await screen.findByText(message)).closest(".toast")).toHaveClass("toast--success");
    expect(onSaved).toHaveBeenCalledWith(result);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("waits for a running character save before it asks for presets", async () => {
    registerVrm();
    let finishSave!: () => void;
    const release = vi.fn();
    beginBusy.mockReturnValueOnce({ release, settled: new Promise<void>((resolve) => (finishSave = resolve)) });
    const draft = vrmCharacter(0);
    bootstrapModelStates.mockResolvedValue(vrmCharacter(2));
    const { onSaved } = renderEditor(draft);

    fireEvent.click(generateButton());
    await act(async () => {});
    expect(beginBusy).toHaveBeenCalledOnce();
    expect(bootstrapModelStates).not.toHaveBeenCalled();
    expect(generateButton().querySelector(".button__spinner")).toBeInTheDocument();

    finishSave();
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(bootstrapModelStates).toHaveBeenCalledOnce();
    await waitFor(() => expect(generateButton()).toBeEnabled());
    expect(release).toHaveBeenCalledOnce();
  });

  it("is only disabled, without a spinner, while a model is being imported", async () => {
    registerVrm();
    importModel.mockReturnValue(new Promise(() => {}));
    renderEditor(vrmCharacter(0));
    fireEvent.change(screen.getByRole("textbox", { name: "Model entry" }), { target: { value: "C:/new.vrm" } });
    fireEvent.click(screen.getByRole("button", { name: "Import model" }));

    await waitFor(() => expect(generateButton()).toBeDisabled());
    expect(generateButton().querySelector(".button__spinner")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New state" })).toBeDisabled();
  });

  it("shows both header actions in the card's action group, and only New state without a PC", () => {
    registerVrm();
    const draft = vrmCharacter(0);
    renderEditor(draft);
    const newState = () => screen.getByRole("button", { name: "New state" });
    expect(generateButton()).toHaveClass("button--ghost");
    expect(newState()).toHaveClass("button--primary");
    for (const button of [generateButton(), newState()]) {
      expect(button.parentElement).toHaveClass("page__actions");
      expect(button.querySelector("svg.button__icon")).toBeInTheDocument();
    }
    cleanup();

    vi.spyOn(runtimeTarget, "isDesktopOnlyFeaturesHidden").mockReturnValue(true);
    renderEditor(draft);
    expect(screen.queryByRole("button", { name: "Generate starter presets" })).not.toBeInTheDocument();
    expect(newState()).toBeEnabled();
  });

  it("surfaces localized preview-unsupported errors from the browser preview platform", async () => {
    const previewPlatform = createBrowserPreviewPlatform();
    let caught: unknown;
    try {
      await previewPlatform.characters.bootstrapModelStates({
        name: "Haru",
        avatar_type: "vrm",
        model_path: "C:/models/haru.vrm",
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(PlatformRequestError);
    expect((caught as PlatformRequestError).errorCode).toBe("preview_unsupported");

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
    bootstrapModelStates.mockRejectedValue(caught);

    renderEditor(draft, "zh_CN");
    fireEvent.click(screen.getByRole("button", { name: "自动生成基础预设" }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("characters.bootstrapModelStates"));
    expect(screen.getByRole("alert").textContent).not.toContain("Preset generation requires the local bridge");
  });
});
