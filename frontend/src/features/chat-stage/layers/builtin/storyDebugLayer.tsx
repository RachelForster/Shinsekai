import { StoryDebugPanel } from "../../components/StoryDebugPanel";
import { defineBuiltinStageLayer } from "../builtinContract";

export const stageLayer = defineBuiltinStageLayer(({ controller: { viewModel } }) => ({
  builtinId: "story-debug",
  id: "builtin:story-debug",
  modes: { miniAvatar: false },
  order: 40,
  pointerMode: "hitbox",
  render: () => <StoryDebugPanel story={viewModel.story} />,
  slot: "drawer",
  source: "builtin",
  visible: ({ miniAvatarActive }) => !miniAvatarActive && Boolean(viewModel.story),
}));
