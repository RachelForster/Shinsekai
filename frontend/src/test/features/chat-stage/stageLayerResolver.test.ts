import { describe, expect, it } from "vitest";

import { resolveStageLayers } from "../../../features/chat-stage/layers/resolver";
import type { StageLayerDefinition, StageLayerResolveContext } from "../../../features/chat-stage/layers/types";
import { computeStageLayerZIndex, STAGE_SLOT_Z_BASE } from "../../../features/chat-stage/layers/zIndex";

const BASE_CTX: StageLayerResolveContext = {
  cgActive: false,
  miniAvatarActive: false,
  replayActive: false,
};

function makeLayer(
  overrides: Partial<StageLayerDefinition> & Pick<StageLayerDefinition, "id" | "slot" | "source">,
): StageLayerDefinition {
  return {
    pointerMode: "none",
    render: ({ zIndex }) => `${overrides.id}:${zIndex}`,
    ...overrides,
  };
}

describe("computeStageLayerZIndex", () => {
  it("computes monotonic Z-bands across slots and clamps orders per source", () => {
    expect(STAGE_SLOT_Z_BASE.backdrop).toBeLessThan(STAGE_SLOT_Z_BASE.cg);
    expect(STAGE_SLOT_Z_BASE.cg).toBeLessThan(STAGE_SLOT_Z_BASE.underlay);
    expect(STAGE_SLOT_Z_BASE.underlay).toBeLessThan(STAGE_SLOT_Z_BASE.scene);
    expect(STAGE_SLOT_Z_BASE.scene).toBeLessThan(STAGE_SLOT_Z_BASE.midground);
    expect(STAGE_SLOT_Z_BASE.midground).toBeLessThan(STAGE_SLOT_Z_BASE.dialog);
    expect(STAGE_SLOT_Z_BASE.dialog).toBeLessThan(STAGE_SLOT_Z_BASE.controls);
    expect(STAGE_SLOT_Z_BASE.controls).toBeLessThan(STAGE_SLOT_Z_BASE.hud);
    expect(STAGE_SLOT_Z_BASE.hud).toBeLessThan(STAGE_SLOT_Z_BASE.chrome);
    expect(STAGE_SLOT_Z_BASE.chrome).toBeLessThan(STAGE_SLOT_Z_BASE.drawer);
    expect(STAGE_SLOT_Z_BASE.drawer).toBeLessThan(STAGE_SLOT_Z_BASE.modal);
    expect(STAGE_SLOT_Z_BASE.modal).toBeLessThan(STAGE_SLOT_Z_BASE.floating);

    expect(computeStageLayerZIndex("scene", -25, "plugin")).toBe(400);
    expect(computeStageLayerZIndex("scene", 150, "plugin")).toBe(499);
    expect(computeStageLayerZIndex("scene", Number.NaN, "builtin")).toBe(450);

    // Plugin HUD layers are capped at +79 so built-in HUD +80..+99 stays above them.
    expect(computeStageLayerZIndex("hud", 95, "plugin")).toBe(879);
    expect(computeStageLayerZIndex("hud", 95, "builtin")).toBe(895);
    expect(computeStageLayerZIndex("hud", 95, "host")).toBe(895);
  });
});

describe("resolveStageLayers", () => {
  it("sorts stably across Z-bands, drops duplicates, and rejects disallowed plugin slots", () => {
    const result = resolveStageLayers(
      [
        makeLayer({ id: "hud-p", slot: "hud", source: "plugin", order: 99 }),
        makeLayer({ id: "dup", slot: "backdrop", source: "host", order: 10 }),
        makeLayer({ id: "dup", slot: "floating", source: "host", order: 90 }),
        makeLayer({ id: "illegal-dialog", slot: "dialog", source: "plugin", order: 10 }),
        makeLayer({ id: "illegal-chrome", slot: "chrome", source: "plugin", order: 10 }),
        makeLayer({ id: "mid-a", slot: "midground", source: "host", order: 20 }),
        makeLayer({ id: "mid-b", slot: "midground", source: "host", order: 20 }),
      ],
      BASE_CTX,
    );

    expect(result.layers.map((layer) => [layer.id, layer.zIndex])).toEqual([
      ["dup", 110],
      ["mid-a", 520],
      ["mid-b", 520],
      ["hud-p", 879],
    ]);
  });

  it("enforces protected built-in guard for plugins, honors keepMounted, and releases replacements on hide or failure", () => {
    const definitions: StageLayerDefinition[] = [
      makeLayer({
        id: "builtin-bg",
        builtinId: "background",
        slot: "backdrop",
        source: "builtin",
        order: 10,
      }),
      makeLayer({
        id: "builtin-sprites",
        builtinId: "sprites",
        slot: "scene",
        source: "builtin",
        order: 50,
        keepMountedWhenHidden: true,
      }),
      makeLayer({
        id: "builtin-input",
        builtinId: "input",
        slot: "controls",
        source: "builtin",
        order: 50,
      }),
      makeLayer({
        id: "plugin-stage-fx",
        slot: "midground",
        source: "plugin",
        order: 30,
        // "input" is protected and must NOT be suppressed by plugins.
        replaces: ["sprites", "input"],
      }),
    ];

    const normal = resolveStageLayers(definitions, BASE_CTX);
    expect([...normal.suppressedBuiltins]).toEqual(["sprites"]);
    const spritesNormal = normal.layers.find((layer) => layer.id === "builtin-sprites");
    expect(spritesNormal).toMatchObject({ hidden: true, suppressed: true });
    expect(normal.layers.find((layer) => layer.id === "builtin-input")).toMatchObject({
      hidden: false,
      suppressed: false,
    });

    // When the replacing plugin layer fails, sprites is restored.
    const failed = resolveStageLayers(definitions, {
      ...BASE_CTX,
      failedLayerIds: new Set(["plugin-stage-fx"]),
    });
    expect([...failed.suppressedBuiltins]).toEqual([]);
    expect(failed.layers.find((layer) => layer.id === "plugin-stage-fx")).toBeUndefined();
    expect(failed.layers.find((layer) => layer.id === "builtin-sprites")).toMatchObject({
      hidden: false,
      suppressed: false,
    });

    // When the replacing plugin layer is hidden by the user, sprites is also restored.
    const hidden = resolveStageLayers(definitions, {
      ...BASE_CTX,
      hiddenLayerIds: new Set(["plugin-stage-fx"]),
    });
    expect([...hidden.suppressedBuiltins]).toEqual([]);
    expect(hidden.layers.find((layer) => layer.id === "builtin-sprites")).toMatchObject({
      hidden: false,
      suppressed: false,
    });
  });

  it("computes mode defaults and host chrome flags accurately", () => {
    const layers: StageLayerDefinition[] = [
      makeLayer({
        id: "plugin-backdrop",
        slot: "backdrop",
        source: "plugin",
        opaqueSurface: true,
        region: { kind: "full" },
      }),
      makeLayer({
        id: "plugin-hud",
        slot: "hud",
        source: "plugin",
        region: { kind: "dock", anchor: "top-right", width: "260px" },
        pointerMode: "auto",
      }),
      makeLayer({
        id: "plugin-float",
        slot: "floating",
        source: "plugin",
        pointerMode: "auto",
        region: { kind: "safe" },
      }),
      makeLayer({
        id: "host-mini-overlay",
        slot: "hud",
        source: "host",
        modes: { miniAvatar: true, cg: true, replay: true },
        blocksStageShortcuts: true,
        region: { kind: "rect", left: 10, top: 10, width: 120, height: 80 },
      }),
    ];

    const normal = resolveStageLayers(layers, BASE_CTX);
    expect(normal.embeddedPluginStage).toBe(true);
    expect(normal.opaqueFullSurface).toBe(true);
    expect(normal.modalBlocking).toBe(true);

    // During CG mode, floating remains visible by default, but full backdrop is hidden.
    const cg = resolveStageLayers(layers, { ...BASE_CTX, cgActive: true });
    expect(cg.layers.map((item) => item.id)).toEqual(["host-mini-overlay", "plugin-float"]);
    expect(cg.embeddedPluginStage).toBe(false);
    expect(cg.opaqueFullSurface).toBe(false);
    expect(cg.modalBlocking).toBe(true);

    // During miniAvatar mode, only explicit miniAvatar:true layers remain visible.
    const mini = resolveStageLayers(layers, { ...BASE_CTX, miniAvatarActive: true });
    expect(mini.layers.map((item) => item.id)).toEqual(["host-mini-overlay"]);
    expect(mini.modalBlocking).toBe(true);

    // A dock/safe plugin HUD without opaque full surface or floating/blocking does not block shortcuts.
    const hudOnly = resolveStageLayers([layers[1]], BASE_CTX);
    expect(hudOnly.embeddedPluginStage).toBe(false);
    expect(hudOnly.opaqueFullSurface).toBe(false);
    expect(hudOnly.modalBlocking).toBe(false);
  });
});
