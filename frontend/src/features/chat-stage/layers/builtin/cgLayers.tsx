import { CgLayer } from "../../components/StageLayers";
import { defineBuiltinStageLayers } from "../builtinContract";

export const stageLayers = defineBuiltinStageLayers(({ controller: { desktop, historyReplay, viewModel } }) => [
  {
    builtinId: "cg",
    id: "builtin:cg",
    keepMountedWhenHidden: true,
    order: 50,
    pointerMode: "none",
    render: ({ hidden }) => <CgLayer hidden={hidden} path={viewModel.cgPath} renderMode="media" />,
    slot: "cg",
    source: "builtin",
    visible: ({ miniAvatarActive }) => viewModel.layers.cg && !miniAvatarActive,
  },
  {
    builtinId: "cg-controls",
    id: "builtin:cg-controls",
    modes: { miniAvatar: false },
    order: 30,
    pointerMode: "hitbox",
    render: ({ hidden }) => (
      <CgLayer
        hidden={hidden}
        onExit={historyReplay.exitCg}
        onSave={() => void historyReplay.saveCg()}
        path={viewModel.cgPath}
        renderMode="controls"
        saving={historyReplay.savingCg}
        standaloneDesktopWindow={desktop.standaloneDesktopWindow}
      />
    ),
    slot: "chrome",
    source: "builtin",
    visible: ({ miniAvatarActive }) => viewModel.layers.cg && !miniAvatarActive,
  },
]);
