import { defineBuiltinStageLayer } from "../builtinContract";
import { StageScrimLayer } from "../StageScrimLayer";

export const stageLayer = defineBuiltinStageLayer(({ controller: { stage } }) => ({
  builtinId: "scrim",
  id: "builtin:scrim",
  modes: { miniAvatar: false },
  order: 80,
  pointerMode: "none",
  render: ({ hidden }) => <StageScrimLayer hidden={hidden} />,
  slot: "midground",
  source: "builtin",
  visible: ({ miniAvatarActive }) => !miniAvatarActive && !stage.transparentBackground,
}));
