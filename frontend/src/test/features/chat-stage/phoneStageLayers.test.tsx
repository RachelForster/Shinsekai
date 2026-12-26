import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";

import type { ChatStagePageController } from "../../../features/chat-stage/controllers/useChatStagePageController";
import { buildBuiltinStageLayers } from "../../../features/chat-stage/layers/builtinRegistry";

type Transport = "connected" | "connecting" | "polling" | "reconnecting";

function layer(
  id: string,
  {
    activeReplay = null,
    phone = true,
    transport = "connected",
  }: { activeReplay?: object | null; phone?: boolean; transport?: Transport } = {},
) {
  const controller = {
    attachments: {},
    commands: {},
    composer: {},
    desktop: {},
    dialogPlayback: {},
    historyReplay: { activeReplay, replaying: Boolean(activeReplay) },
    layers: { managedPluginLayers: [] },
    modals: { agentWork: {} },
    pluginOverlay: {},
    runtime: {
      dialogToolbarDetached: true,
      dialogToolbarPlacement: "dialog-top",
      runtimeConfig: { autoHideInput: true, autoHideTopTools: true, immersiveMode: true },
    },
    screenShare: { videoCall: { active: false, starting: false } },
    // Nothing to say and nothing to type into: a novel, or an error notice.
    stage: { dialogSurfaceVisible: false, phoneLayoutActive: phone },
    state: { turnOptions: {} },
    viewModel: {
      layers: { input: false },
      sprites: [],
      stats: [],
      statusText: "idle",
      transportMode: "websocket",
      transportState: transport,
    },
  } as unknown as ChatStagePageController;
  const found = buildBuiltinStageLayers({ controller, t: (key) => key }).find((entry) => entry.builtinId === id)!;
  return {
    element: () =>
      (found.render as (context: { hidden: boolean }) => ReactElement<Record<string, unknown>>)({ hidden: false }),
    visible: (found.visible as (context: { miniAvatarActive: boolean }) => boolean)({ miniAvatarActive: false }),
  };
}

const statusLine = (transport: Transport) => layer("top-tools", { transport }).element().props.status;

describe("the phone stage's layers", () => {
  it("keeps the row with the menu when the stage has neither a line nor a composer", () => {
    expect(layer("dialog-toolbar").visible).toBe(true);
    expect(layer("dialog-toolbar").element().props.className).toBe("phone-stage-controls-layer");
    // On the desktop the toolbar belongs to the dialogue; during a replay the replay bar stands in for it.
    expect(layer("dialog-toolbar", { phone: false }).visible).toBe(false);
    expect(layer("dialog-toolbar", { activeReplay: {} }).visible).toBe(false);
  });

  it("never hides the composer by itself, which a finger could not bring back", () => {
    expect(layer("input").element().props.autoHide).toBe(false);
    expect(layer("input", { phone: false }).element().props.autoHide).toBe(true);
  });

  it("says in the top bar when the connection is gone", () => {
    expect(statusLine("connected")).toBe("chat.runtimeStatus.plain.idle");
    expect(statusLine("reconnecting")).toBe("chat.transport.reconnecting");
    expect(statusLine("polling")).toBe("chat.transport.polling · chat.runtimeStatus.plain.idle");
    expect(layer("top-tools", { transport: "reconnecting" }).element().props.offline).toBe(true);
    expect(layer("top-tools").element().props.offline).toBe(false);
  });
});
