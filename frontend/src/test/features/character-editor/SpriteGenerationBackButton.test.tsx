import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SpriteGenerationPage } from "../../../features/character-editor/SpriteGenerationPage";
import { I18nProvider } from "../../../shared/i18n";
import { characterRow, pendingReply } from "./characterPageServer";

const repository = vi.hoisted(() => ({
  planCharacterSprites: vi.fn(),
  spriteMouthRepository: { generate: vi.fn(), remove: vi.fn(), save: vi.fn(), status: vi.fn() },
}));
const native = vi.hoisted(() => ({ onBackButtonPress: vi.fn() }));

vi.mock("../../../entities/character/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/character/repository")>()),
  ...repository,
}));
vi.mock("@tauri-apps/api/app", () => ({ onBackButtonPress: native.onBackButtonPress }));

/** Presses the phone's back button as the app would report it. */
function pressBack() {
  act(() => native.onBackButtonPress.mock.calls.at(-1)?.[0]({ canGoBack: true }));
}

async function openWorkshop() {
  const onClose = vi.fn();
  render(
    <I18nProvider language="en">
      <SpriteGenerationPage character={characterRow("Mika")} name="Mika" onClose={onClose} onImported={vi.fn()} />
    </I18nProvider>,
  );
  await waitFor(() => expect(native.onBackButtonPress).toHaveBeenCalled());
  return onClose;
}

describe("the Android back button in the sprite workshop", () => {
  const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);

  beforeEach(() => {
    vi.clearAllMocks();
    native.onBackButtonPress.mockResolvedValue({ unregister: async () => undefined });
    repository.spriteMouthRepository.status.mockResolvedValue({
      compatible: true,
      device: "auto",
      missing: [],
      modelDirectory: "models",
      models: [],
      modelsReady: true,
      pythonPath: "python.exe",
      runtimeReady: true,
      version: [3, 13],
    });
    vi.stubGlobal("ShinsekaiAndroid", { isAvailable: () => true, setPageClosesOnBack: vi.fn() });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("closes the workshop and leaves the page behind it alone", async () => {
    const onClose = await openWorkshop();
    pressBack();
    expect(onClose).toHaveBeenCalledOnce();
    expect(back).not.toHaveBeenCalled();
  });

  it("does nothing while a request runs, and asks before planned sprites are dropped", async () => {
    const plan = pendingReply<unknown>();
    repository.planCharacterSprites.mockImplementation(() => plan.promise);
    const onClose = await openWorkshop();
    fireEvent.click(screen.getByRole("button", { name: "Plan prompts and tags" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Close" })).toBeDisabled());
    pressBack();
    expect(screen.queryByText("Leave sprite generation?")).not.toBeInTheDocument();

    await act(async () => plan.resolve({ items: [{ prompt: "smile pose", tagging: "smile" }] }));
    await screen.findByDisplayValue("smile pose");
    pressBack();
    expect(screen.getByText("Leave sprite generation?")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
  });
});
