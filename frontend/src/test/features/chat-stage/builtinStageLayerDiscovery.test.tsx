import { describe, expect, it } from "vitest";

import type { ChatStagePageController } from "../../../features/chat-stage/controllers/useChatStagePageController";
import {
  buildBuiltinStageLayers,
  collectBuiltinStageLayers,
  defineBuiltinStageLayer,
  defineBuiltinStageLayers,
  type BuiltinStageLayerContext,
} from "../../../features/chat-stage/layers/builtinRegistry";
import { computeStageLayerZIndex } from "../../../features/chat-stage/layers/zIndex";

function createMinimalCtx(): BuiltinStageLayerContext {
  const controller = {
    attachments: {},
    commands: {},
    composer: {},
    desktop: {},
    dialogPlayback: {},
    historyReplay: {},
    modals: {},
    pluginOverlay: {},
    runtime: { runtimeConfig: {} },
    screenShare: { screenSharePreflight: {}, videoCall: { active: false, starting: false } },
    stage: {},
    state: {},
    viewModel: { layers: {} },
  } as unknown as ChatStagePageController;

  return {
    controller,
    t: (key) => key,
  };
}

describe("builtin stage layer discovery", () => {
  it("discovers all built-in stage layers with unique IDs", () => {
    const layers = buildBuiltinStageLayers(createMinimalCtx());
    const ids = layers.map((layer) => layer.id);

    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(
      expect.arrayContaining([
        "builtin:background",
        "builtin:cg",
        "builtin:cg-controls",
        "builtin:ambient-back",
        "builtin:ambient-front",
        "builtin:sprites",
        "builtin:scrim",
        "builtin:busy",
        "builtin:notification",
        "builtin:stats",
        "builtin:token-usage",
        "builtin:reaction-bubble",
        "builtin:effect-image",
        "builtin:task-cards",
        "builtin:top-tools",
        "builtin:dialog-stack",
        "builtin:dialog-toolbar",
        "builtin:input",
        "builtin:replay-bar",
        "builtin:mini-avatar",
        "builtin:video-call",
        "builtin:story-debug",
        "builtin:novel-drawer",
        "builtin:config-dialog",
        "builtin:history-dialog",
        "builtin:screen-share-settings",
        "builtin:screen-share-preflight",
        "builtin:camera-capture",
        "builtin:screenshot-capture",
      ]),
    );
    expect(layers).toHaveLength(29);
    const zIndices = layers.map((layer) => computeStageLayerZIndex(layer.slot, layer.order, layer.source));
    expect(new Set(zIndices).size).toBe(layers.length);
  });

  it("collects custom self-registered layers without touching types.ts and rejects duplicates or malformed exports", () => {
    const ctx = createMinimalCtx();
    const collected = collectBuiltinStageLayers(
      {
        "./builtin/customSingle.tsx": {
          stageLayer: defineBuiltinStageLayer(() => ({
            builtinId: "my-new-layer",
            id: "builtin:my-new-layer",
            pointerMode: "none",
            render: () => null,
            slot: "hud",
            source: "builtin",
          })),
        },
        "./builtin/customMulti.tsx": {
          stageLayers: defineBuiltinStageLayers(() => [
            {
              builtinId: "another-layer",
              id: "builtin:another-layer",
              pointerMode: "hitbox",
              render: () => null,
              slot: "modal",
              source: "builtin",
            },
          ]),
        },
        "./builtin/optionalEmpty.tsx": {
          stageLayer: defineBuiltinStageLayer(() => null),
        },
        "./builtin/helperOnly.tsx": { someHelper: () => true },
      },
      ctx,
    );

    expect(collected.map((layer) => layer.id)).toEqual(["builtin:another-layer", "builtin:my-new-layer"]);

    expect(() =>
      collectBuiltinStageLayers(
        {
          "./builtin/a.tsx": {
            stageLayer: defineBuiltinStageLayer(() => ({
              id: "builtin:dup",
              pointerMode: "none",
              render: () => null,
              slot: "hud",
              source: "builtin",
            })),
          },
          "./builtin/b.tsx": {
            stageLayer: defineBuiltinStageLayer(() => ({
              id: "builtin:dup",
              pointerMode: "none",
              render: () => null,
              slot: "hud",
              source: "builtin",
            })),
          },
        },
        ctx,
      ),
    ).toThrow(/Duplicate builtin stage layer id "builtin:dup"/);

    expect(() => collectBuiltinStageLayers({ "./builtin/badFactory.tsx": { stageLayer: 123 } }, ctx)).toThrow(
      /Invalid stageLayer export/,
    );

    expect(() =>
      collectBuiltinStageLayers(
        {
          "./builtin/badLayer.tsx": {
            stageLayer: () => ({ id: "", slot: "hud" }),
          },
        },
        ctx,
      ),
    ).toThrow(/Invalid builtin stage layer produced/);
  });
});
