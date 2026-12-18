import { useEffect, useRef } from "react";

import { useI18n } from "../../shared/i18n";
import { ImActiveCallOverlay } from "./components/ImActiveCallOverlay";
import { ImCallOverlays } from "./components/ImCallOverlays";
import { ImComposer } from "./components/ImComposer";
import { ImHeader } from "./components/ImHeader";
import { ImMessageList } from "./components/ImMessageList";
import { ImSidebar } from "./components/ImSidebar";
import { useInstantMessageSession } from "./useInstantMessageSession";
import "./InstantMessageView.css";

export interface InstantMessageViewProps {
  autoOpenCreate?: boolean;
  initialCreateTitle?: string;
  onCloseTab?: () => void;
  onConsumeAutoCreate?: () => void;
}

export function InstantMessageView({
  autoOpenCreate,
  initialCreateTitle,
  onCloseTab,
  onConsumeAutoCreate,
}: InstantMessageViewProps) {
  const { t } = useI18n();
  const shellRef = useRef<HTMLDivElement | null>(null);
  const session = useInstantMessageSession({ initialCreateTitle });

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
    outfitCatalog,
    outfitSelections,
    recentInputs,
    removeAttachment,
    search,
    selectThread,
    sendKeyMode,
    sending,
    setCallMinimized,
    setCharacterOutfitGroup,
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
          isSpeaking={Boolean(voicePlayer.playingVoiceId)}
          micActive={media.asrRecording}
          minimized={callMinimized}
          onHangUp={() => void session.hangUpCall("ended")}
          onMinimizedChange={setCallMinimized}
          onSkipSpeech={voicePlayer.stopVoicePlayback}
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
          outfitSelections={outfitSelections}
          subtitle={callSubtitle}
        />

        <ImMessageList
          activeThread={activeThread}
          characters={characters}
          context={activeContext}
          onCopyMessage={handleCopyMessage}
          onToggleVoice={(voiceId) => void voicePlayer.toggleVoicePlayback(voiceId)}
          playingVoiceId={voicePlayer.playingVoiceId}
          sending={sending}
          timelineItems={timelineItems}
          typingSpeaker={typingSpeaker}
        />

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
          onSelectOutfitGroup={setCharacterOutfitGroup}
          onSendKeyModeChange={setSendKeyMode}
          onSubmit={submitComposer}
          outfitCatalog={outfitCatalog}
          outfitSelections={outfitSelections}
          previousMessages={recentInputs}
          sendKeyMode={sendKeyMode}
          value={draft}
        />
      </main>

      <ImCallOverlays session={session} />
    </div>
  );
}
