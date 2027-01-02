import { AmbientLayer } from "../../components/StageLayers";
import { defineBuiltinStageLayers } from "../builtinContract";

export const stageLayers = defineBuiltinStageLayers(({ controller: { state } }) => [
  {
    builtinId: "ambient-back",
    id: "builtin:ambient-back",
    modes: { miniAvatar: false },
    order: 50,
    pointerMode: "none",
    render: ({ hidden }) => <AmbientLayer effects={state.ambientEffects ?? []} hidden={hidden} layer="back" />,
    slot: "underlay",
    source: "builtin",
    visible: ({ miniAvatarActive }) => !miniAvatarActive && (state.ambientEffects?.length ?? 0) > 0,
  },
  {
    builtinId: "ambient-front",
    id: "builtin:ambient-front",
    modes: { miniAvatar: false },
    order: 20,
    pointerMode: "none",
    render: ({ hidden }) => <AmbientLayer effects={state.ambientEffects ?? []} hidden={hidden} layer="front" />,
    slot: "midground",
    source: "builtin",
    visible: ({ miniAvatarActive }) => !miniAvatarActive && (state.ambientEffects?.length ?? 0) > 0,
  },
]);
