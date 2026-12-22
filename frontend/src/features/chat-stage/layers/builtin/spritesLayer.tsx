import { SpriteLayer } from "../../components/StageLayers";
import { runtimeSpriteFraming, runtimeSpriteScale } from "../../runtimeConfig";
import { defineBuiltinStageLayer } from "../builtinContract";

export const stageLayer = defineBuiltinStageLayer(
  ({ controller: { desktop, dialogPlayback, runtime, stage, viewModel } }) => ({
    builtinId: "sprites",
    id: "builtin:sprites",
    keepMountedWhenHidden: true,
    order: 50,
    pointerMode: "hitbox",
    render: ({ hidden }) => (
      <SpriteLayer
        hidden={hidden}
        onDragStart={desktop.standaloneDesktopWindow ? desktop.handleWindowDrag : undefined}
        responding={viewModel.status === "speaking" || viewModel.status === "streaming" || dialogPlayback.typingDialog}
        runtimeFramingForSprite={(sprite, index) => runtimeSpriteFraming(runtime.runtimeConfig, sprite, index)}
        runtimeScaleForSprite={(sprite, index) => runtimeSpriteScale(runtime.runtimeConfig, sprite, index)}
        slotCount={stage.spriteSlotCount}
        speaker={viewModel.dialogCharacterName}
        spriteMotions={viewModel.spriteMotions}
        sprites={stage.stageSprites}
        thinkingCharacterName={viewModel.thinkingCharacterName}
      />
    ),
    slot: "scene",
    source: "builtin",
    visible: ({ miniAvatarActive }) => viewModel.layers.sprites && !miniAvatarActive,
  }),
);
