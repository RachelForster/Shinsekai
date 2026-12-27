import { HistoryDialog } from "../../components/HistoryDialog";
import { HistoryExportDialog } from "../../replay/HistoryExportDialog";
import { defineBuiltinStageLayer } from "../builtinContract";

export const stageLayer = defineBuiltinStageLayer(
  ({ controller: { commands, historyReplay, pluginOverlay, stage, state, viewModel } }) => ({
    builtinId: "history-dialog",
    id: "builtin:history-dialog",
    // Behind a replay the history keeps its search and scroll position; the key starts each new visit afresh.
    keepMountedWhenHidden: true,
    order: 80,
    pointerMode: "hitbox",
    render: () => (
      <>
        <HistoryDialog
          behaviorId={viewModel.behavior?.behaviorId}
          entries={state.historyEntries ?? []}
          key={historyReplay.historyVisit}
          loading={commands.historyLoading}
          onClear={() => void commands.sendCommand({ type: "clear-history" })}
          onClose={historyReplay.closeHistoryDialog}
          onExportImage={(blob) => historyReplay.exportHistory(blob, "png")}
          onOpenPluginPage={pluginOverlay.openPluginPage}
          onRefresh={() => {
            void commands.refreshHistory();
          }}
          onReplayVoice={(voiceId) => void historyReplay.replayHistoryVoice(voiceId)}
          onRevert={(userIndex) => historyReplay.setConfirmRevertUserIndex(userIndex)}
          onSaveVoice={(voiceId) => void commands.sendCommand({ payload: voiceId, type: "save-history-voice" })}
          onStartReplay={historyReplay.startReplay}
          onToggleVoiceArchive={(enabled) => void commands.sendCommand({ payload: enabled, type: "set-voice-archive" })}
          onVnExportOpenChange={historyReplay.setHistoryVnExportOpen}
          open={historyReplay.historyDialogOpen && !historyReplay.historyExport}
          recordAudio={historyReplay.recordReplayAudio}
          replayDisabled={stage.replayDisabled}
          sessionId={state.sessionId}
          userDisplayName={viewModel.userDisplayName}
          voiceArchiveEnabled={state.voiceArchiveEnabled === true}
        />
        {historyReplay.historyExport ? (
          <HistoryExportDialog
            onClose={() => historyReplay.setHistoryExport(undefined)}
            result={historyReplay.historyExport}
          />
        ) : null}
      </>
    ),
    slot: "drawer",
    source: "builtin",
    visible: () => historyReplay.historyDialogOpen || Boolean(historyReplay.historyExport),
  }),
);
