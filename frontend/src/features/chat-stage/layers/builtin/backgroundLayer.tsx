import { BackgroundLayer } from "../../components/StageLayers";
import { defineBuiltinStageLayer } from "../builtinContract";

export const stageLayer = defineBuiltinStageLayer(({ controller: { desktop, stage, viewModel } }) => ({
  builtinId: "background",
  id: "builtin:background",
  keepMountedWhenHidden: true,
  order: 50,
  pointerMode: "hitbox",
  render: ({ hidden }) => (
    <BackgroundLayer
      hidden={hidden}
      onDragStart={
        desktop.standaloneDesktopWindow && !stage.transparentBackground ? desktop.handleWindowDrag : undefined
      }
      path={viewModel.backgroundPath}
      transition={viewModel.backgroundTransition}
      transparent={stage.transparentBackground}
    />
  ),
  slot: "backdrop",
  source: "builtin",
  visible: ({ miniAvatarActive }) => viewModel.layers.background && !miniAvatarActive,
}));
