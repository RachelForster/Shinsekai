// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatStagePageController } from "../../../features/chat-stage/controllers/useChatStagePageController";
import { buildBuiltinStageLayers } from "../../../features/chat-stage/layers/builtinRegistry";
import { ReplayControls, type ActiveReplay } from "../../../features/chat-stage/replay/ReplayControls";
import { I18nProvider } from "../../../shared/i18n";
import type { ChatReplayProgress } from "../../../shared/platform/types";

const mocks = vi.hoisted(() => ({
  cancelChatReplay: vi.fn(async () => undefined),
  controlChatReplay: vi.fn(async () => undefined),
}));
vi.mock("../../../entities/chat/repository", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...mocks,
}));

const read = (path: string): string => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const replayCss = read("src/features/chat-stage/replay/replay.css");
const phoneControlsCss = read("src/app/shell/mobile-chat-stage-controls.css");

const replay = {
  generate: false,
  snapshot: { id: "clip", entries: [1, 2, 3].map((position) => ({ key: `${position}`, position, text: "" })) },
} as unknown as ActiveReplay;
const progress = (patch: Partial<ChatReplayProgress> = {}): ChatReplayProgress => ({
  id: "clip",
  index: 1,
  total: 3,
  paused: true,
  ended: false,
  waiting: false,
  error: "",
  ...patch,
});

function layers(activeReplay: ActiveReplay | null) {
  const controller = {
    desktop: {},
    dialogPlayback: {},
    historyReplay: { activeReplay, replaying: Boolean(activeReplay) },
    modals: {},
    pluginOverlay: {},
    runtime: { dialogToolbarDetached: true, dialogToolbarPlacement: "dialog-top", runtimeConfig: {} },
    screenShare: { videoCall: { active: false, starting: false } },
    stage: { dialogSurfaceVisible: true },
    state: {},
    viewModel: { layers: { input: true } },
  } as unknown as ChatStagePageController;
  const built = buildBuiltinStageLayers({ controller, t: (key) => key });
  const visible = (id: string) => {
    const layer = built.find((candidate) => candidate.builtinId === id)!;
    return (layer.visible as (context: { miniAvatarActive: boolean }) => boolean)({ miniAvatarActive: false });
  };
  return { bar: built.find((layer) => layer.builtinId === "replay-bar")!, visible };
}

const show = (value: ChatReplayProgress) =>
  render(
    <I18nProvider language="en">
      <ReplayControls onExit={() => undefined} progress={value} replay={replay} />
    </I18nProvider>,
  );

describe("replay bar", () => {
  beforeEach(() => vi.clearAllMocks());

  it("has a layer of its own beside the input bar, and the toolbar leaves while it shows", () => {
    const replaying = layers(replay);
    expect(replaying.bar.slot).toBe("controls");
    expect(replaying.bar.pointerMode).toBe("hitbox");
    expect([replaying.visible("replay-bar"), replaying.visible("dialog-toolbar")]).toEqual([true, false]);
    const live = layers(null);
    expect([live.visible("replay-bar"), live.visible("dialog-toolbar")]).toEqual([false, true]);
  });

  it("lies on the stage's bottom edge and lifts the line the input bar stands on", () => {
    expect(replayCss).toMatch(/\.chat-replay-layer \{[^}]*bottom: var\(--chat-replay-bar-bottom\);/);
    expect(replayCss).toMatch(
      /\.chat-stage:has\(\.chat-replay-layer\) \{[^}]*--stage-dock-floor: calc\(\s*var\(--chat-replay-bar-bottom\) \+ var\(--chat-replay-bar-height\)/,
    );
    for (const path of [
      "src/features/chat-stage/styles/input-layer.css",
      "src/app/shell/mobile-chat-stage-input.css",
    ]) {
      expect(read(path)).toContain("bottom: var(--stage-dock-floor);");
    }
    // The dialog clears the input bar from the same line, on the desktop and on phones.
    for (const path of ["src/features/chat-stage/styles/base.css", "src/features/chat-stage/styles/desktop-dock.css"]) {
      expect(read(path)).toMatch(/--stage-control-stack-height: calc\(\s*var\(--stage-dock-floor\)/);
    }
    for (const path of ["src/app/shell/mobile-chat-stage.css", "src/app/shell/mobile-chat-stage-controls.css"]) {
      expect(read(path)).toMatch(/--mobile-stage-dialog-bottom: calc\(\s*var\(--stage-dock-floor\)/);
    }
  });

  it("is as wide as the dock and takes the input panel's colours", () => {
    expect(replayCss).toMatch(
      /\[data-desktop-dock="true"\] \.chat-replay-layer \{\s*width: calc\(var\(--chat-dock-width\)/,
    );
    expect(replayCss).toMatch(/\.chat-replay-player \{[^}]*background: var\(--chat-input-background\);/);
    expect(replayCss).toMatch(/\.chat-replay-player \{[^}]*border: 1px solid var\(--chat-input-border-color\);/);
  });

  it("keeps 40px touch targets on phones", () => {
    const rule = phoneControlsCss.match(
      /:is\(\.chat-replay-handle, \.chat-replay-controls \.chat-replay-icon\) \{([^}]*)\}/,
    );
    expect(rule?.[1]).toContain("min-width: 40px;");
    expect(rule?.[1]).toContain("min-height: 40px;");
  });

  it("shows only the progress while collapsed and every control once opened", () => {
    const { container } = show(progress());
    const player = container.querySelector<HTMLElement>(".chat-replay-player")!;
    const handle = container.querySelector<HTMLElement>(".chat-replay-handle")!;
    const controls = container.querySelector<HTMLElement>(".chat-replay-controls")!;
    expect(player).toHaveAttribute("data-chat-stage-hitbox", "true");
    expect(player.style.getPropertyValue("--replay-progress")).toBe("50%");
    expect(handle).toHaveAttribute("aria-expanded", "false");
    expect(controls.hidden).toBe(true);
    expect(container.querySelector(".chat-replay-line")).not.toBeNull();

    fireEvent.click(handle);
    expect(handle).toHaveAttribute("aria-expanded", "true");
    expect(controls.hidden).toBe(false);
    expect(container.querySelector(".chat-replay-line")).toBeNull();
    expect(within(controls).getAllByRole("button")).toHaveLength(5);
    expect(screen.getByRole("slider")).toHaveValue("1");
    expect(controls).toHaveTextContent("2/3");

    fireEvent.click(within(controls).getAllByRole("button")[2]);
    expect(mocks.controlChatReplay).toHaveBeenCalledWith("clip", { action: "seek", index: 2 });
    fireEvent.click(handle);
    expect(controls.hidden).toBe(true);
  });

  it("turns off the step that leads past the last line", () => {
    const { container } = show(progress({ index: 2, ended: true }));
    fireEvent.click(container.querySelector(".chat-replay-handle")!);
    const [previous, restart, next] = within(container.querySelector<HTMLElement>(".chat-replay-controls")!)
      .getAllByRole("button")
      .slice(0, 3);
    expect(previous).toBeEnabled();
    expect(next).toBeDisabled();
    fireEvent.click(restart);
    expect(mocks.controlChatReplay).toHaveBeenCalledWith("clip", { action: "seek", index: 0, playing: true });
  });
});
