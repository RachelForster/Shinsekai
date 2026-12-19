import { useEffect, useRef, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { useI18n } from "../../shared/i18n";
import { useToast } from "../../shared/ui";
import { ImActiveCallOverlay } from "./components/call/ImActiveCallOverlay";
import { ImCallOverlays } from "./components/call/ImCallOverlays";
import { ImForwardDialog } from "./components/dialogs/ImForwardDialog";
import { ImForwardPreviewDialog } from "./components/dialogs/ImForwardPreviewDialog";
import { ImComposer } from "./components/ImComposer";
import { ImHeader } from "./components/ImHeader";
import { ImMessageList } from "./components/ImMessageList";
import { ImSelectionBar } from "./components/ImSelectionBar";
import { ImSidebar } from "./components/ImSidebar";
import { useImMessageSelection } from "./hooks/useImMessageSelection";
import { useInstantMessageSession } from "./hooks/useInstantMessageSession";
import "./InstantMessageView.css";

export interface InstantMessageViewProps {
  autoOpenCreate?: boolean;
  initialCreateTitle?: string;
  onCloseTab?: () => void;
  onConsumeAutoCreate?: () => void;
  workspaceSwitcher?: ReactNode;
}

export function InstantMessageView({
  autoOpenCreate,
  initialCreateTitle,
  onCloseTab,
  onConsumeAutoCreate,
  workspaceSwitcher,
}: InstantMessageViewProps) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const client = useQueryClient();
  const shellRef = useRef<HTMLDivElement | null>(null);
  const session = useInstantMessageSession({ initialCreateTitle });
  const selection = useImMessageSelection({
    activeMessages: session.activeMessages,
    activeThreadId: session.activeThreadId,
    client,
    deliverAssistantTurn: session.deliverAssistantTurn,
    showToast,
    t,
    threads: session.threads,
  });

  const {
    activeContext,
    activeThread,
    activeThreadId,
    attachments,
    callMinimized,
    callState,
    callSubtitle,
    characters,
    controllerContext,
    draft,
    fileInputRef,
    filteredThreads,
    handleCopyMessage,
    imageInputRef,
    media,
    mobileView,
    onPickedFiles,
    openPopover,
    recentInputs,
    removeAttachment,
    search,
    selectThread,
    sendKeyMode,
    sendMessageText,
    sending,
    setCallMinimized,
    setConfirmClearHistory,
    setDraft,
    setMobileView,
    setOpenPopover,
    setQuickCreateOpen,
    setQuickCreateTitle,
    setSearch,
    setSendKeyMode,
    setThreadSettingsOpen,
    submitComposer,
    threadsLoading,
    timelineItems,
    triggerProactiveNow,
    ttsWarming,
    typingSpeaker,
    updateActiveThread,
    updateVoiceFrequency,
    uploadFiles,
    uploadingFiles,
    videoStage,
    voicePlayer,
    warmupInfo,
  } = session;

  useEffect(() => {
    if (!autoOpenCreate) return;
    setQuickCreateTitle(initialCreateTitle ?? "");
    setQuickCreateOpen(true);
    onConsumeAutoCreate?.();
  }, [autoOpenCreate, initialCreateTitle, onConsumeAutoCreate, setQuickCreateOpen, setQuickCreateTitle]);

  useEffect(() => {
    if (openPopover === null) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && !shellRef.current?.contains(target)) {
        setOpenPopover(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenPopover(null);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openPopover, setOpenPopover]);

  const composerDisabled = !activeThread || sending || uploadingFiles;
  const canSubmit = !composerDisabled && (Boolean(draft.trim()) || attachments.length > 0);
  const effectiveMobileView = activeThread ? mobileView : "list";

  return (
    <div className="im-shell" data-mobile-view={effectiveMobileView} ref={shellRef}>
      <ImSidebar
        activeThreadId={activeThreadId}
        characters={characters}
        headerSwitcher={workspaceSwitcher}
        loading={threadsLoading}
        onOpenQuickCreate={(prefill) => {
          setQuickCreateTitle(prefill ?? "");
          setQuickCreateOpen(true);
        }}
        onSearchChange={setSearch}
        onSelectThread={selectThread}
        search={search}
        threads={filteredThreads}
      />

      <main aria-label={t("im.tab.instantMessage")} className="im-main">
        <ImHeader
          activeThread={activeThread}
          context={activeContext}
          controllerContext={controllerContext}
          onBackToList={() => setMobileView("list")}
          onClearHistory={() => setConfirmClearHistory(true)}
          onClosePopover={() => setOpenPopover(null)}
          onOpenThreadSettings={() => setThreadSettingsOpen(true)}
          onTriggerProactive={() => {
            setOpenPopover(null);
            void triggerProactiveNow();
          }}
          onUpdateProactive={(patch) => void updateActiveThread(patch)}
          onUpdateVoiceFrequency={(freq) => void updateVoiceFrequency(freq)}
          ttsWarming={ttsWarming}
          warmupInfo={warmupInfo}
        />

        <ImActiveCallOverlay
          activeThread={activeThread}
          bindPreviewVideo={media.bindPreviewVideo}
          callState={callState}
          cameraActive={media.cameraActive}
          cameraEnabled={media.cameraEnabled}
          cameraStarting={media.cameraStarting}
          characters={characters}
          isSpeaking={Boolean(voicePlayer.playingVoiceId || videoStage.playingVoiceId)}
          micActive={media.asrRecording}
          minimized={callMinimized}
          onHangUp={() => void session.hangUpCall("ended")}
          onMinimizedChange={setCallMinimized}
          onSendMessage={sendMessageText}
          onSkipSpeech={() => {
            voicePlayer.stopVoicePlayback();
            videoStage.stopCallVoice();
          }}
          onSwitchMode={(mode) => {
            if (mode === "video") {
              media.startCamera();
            } else {
              media.stopCamera();
            }
            session.setCallState((prev) => ({ ...prev, mode }));
          }}
          onToggleMic={() => void media.toggleVoiceInput()}
          onToggleSelfCamera={media.toggleCamera}
          sending={sending}
          subtitle={callSubtitle}
          videoStage={videoStage}
        />

        <ImMessageList
          activeThread={activeThread}
          characters={characters}
          listRef={selection.listRef}
          marqueeRect={selection.marqueeRect}
          onCopyMessage={handleCopyMessage}
          onEnterSelectionMode={selection.enterSelectionMode}
          onForwardSingle={(messageId) => selection.openForwardModal("single", [messageId])}
          onOpenForwardPreview={selection.setForwardPreview}
          onPointerDown={selection.handlePointerDown}
          onToggleSelectMessage={selection.toggleSelectMessage}
          onToggleVoice={(voiceId) => void voicePlayer.toggleVoicePlayback(voiceId)}
          playingVoiceId={voicePlayer.playingVoiceId}
          scrollRefExternal={selection.scrollRef}
          selectedIds={selection.selectedIds}
          selectionMode={selection.selectionMode}
          sending={sending}
          timelineItems={timelineItems}
          typingSpeaker={typingSpeaker}
        />

        {selection.selectionMode ? (
          <ImSelectionBar
            onCancel={selection.clearSelection}
            onCopy={selection.copySelectedMessages}
            onForwardMerged={() => selection.openForwardModal("merged")}
            onForwardSingle={() => selection.openForwardModal("single")}
            selectedCount={selection.selectedIds.size}
          />
        ) : (
          <ImComposer
            asrRecording={media.asrRecording}
            asrTranscribing={media.asrTranscribing}
            attachments={attachments}
            canSubmit={canSubmit}
            controllerContext={controllerContext}
            disabled={composerDisabled}
            fileInputRef={fileInputRef}
            imageInputRef={imageInputRef}
            onCloseAction={() => {
              if (onCloseTab) {
                onCloseTab();
              } else {
                setMobileView("list");
              }
            }}
            onDraftChange={setDraft}
            onDropFiles={uploadFiles}
            onPickedFiles={onPickedFiles}
            onRemoveAttachment={removeAttachment}
            onSendKeyModeChange={setSendKeyMode}
            onSubmit={submitComposer}
            previousMessages={recentInputs}
            sendKeyMode={sendKeyMode}
            value={draft}
          />
        )}
      </main>

      <ImCallOverlays session={session} />
      <ImForwardDialog
        characters={characters}
        messageCount={selection.forwardModal?.messageIds.length ?? 0}
        mode={selection.forwardModal?.mode ?? "merged"}
        onClose={() => selection.setForwardModal(null)}
        onConfirm={selection.submitForward}
        open={Boolean(selection.forwardModal)}
        submitting={selection.submittingForward}
        threads={session.threads}
      />
      <ImForwardPreviewDialog data={selection.forwardPreview} onClose={() => selection.setForwardPreview(null)} />
    </div>
  );
}
