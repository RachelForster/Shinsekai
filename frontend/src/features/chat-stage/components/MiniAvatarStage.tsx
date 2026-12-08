import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";

import type { VisualFraming } from "../../../modules/character-visual";
import type { DesktopMiniDockSide } from "../../../shared/desktop/desktopApi";
import { useI18n } from "../../../shared/i18n";
import type {
  ChatAttachmentInput,
  ChatCommand,
  ChatOption,
  ChatToolConfirmation,
  PlayerPortrait,
} from "../../../shared/platform/types";
import { useDismissableLayer } from "../hooks/useDismissableLayer";
import { useMiniAvatarDrag } from "../hooks/useMiniAvatarDrag";
import { useMiniAvatarHoverState } from "../hooks/useMiniAvatarHoverState";
import { useMiniAvatarInputPinning } from "../hooks/useMiniAvatarInputPinning";
import { useMiniAvatarShortcuts } from "../hooks/useMiniAvatarShortcuts";
import { DEFAULT_MINI_INPUT_SHORTCUT, normalizeMiniInputShortcut } from "../miniInputShortcut";
import { chatStageSpriteCharacterName } from "../state/sprites";
import type { ChatStageSprite, ChatStageSpriteReaction } from "../state/types";
import { MiniAvatarInputBar } from "./MiniAvatarInputBar";
import { MiniAvatarRadialControls } from "./MiniAvatarRadialControls";
import { MiniAvatarSpeechBubble } from "./MiniAvatarSpeechBubble";
import { MiniAvatarViewport } from "./MiniAvatarViewport";
import {
  MINI_AVATAR_HOVER_HIDE_MS,
  MINI_AVATAR_IDLE_BUBBLE_HIDE_MS,
  MINI_AVATAR_MODEL_FRAMING,
  composeMiniAvatarFraming,
  resolveMiniAvatarSpeaker,
  speakerNameFallback,
} from "./miniAvatarDisplay";

export { MINI_AVATAR_HOVER_HIDE_MS, MINI_AVATAR_IDLE_BUBBLE_HIDE_MS, resolveMiniAvatarSpeaker };

export interface MiniAvatarStageProps {
  asrEnabled: boolean;
  asrLoading: boolean;
  asrRunning: boolean;
  attachments: ChatAttachmentInput[];
  autoPlay?: boolean;
  batchEnabled: boolean;
  busyText?: string;
  canAdvance: boolean;
  dialogCharacterName?: string;
  dialogText: string;
  dialogVisible: boolean;
  dockSide: DesktopMiniDockSide;
  inputDisabled: boolean;
  inputValue: string;
  locked?: boolean;
  longPressTalk?: boolean;
  miniInputShortcut?: string;
  notificationText?: string;
  notificationVisible: boolean;
  onAdvance: () => void;
  onAutoPlayChange?: (value: boolean) => void;
  onChangeInput: (value: string) => void;
  onCommand: (command: ChatCommand) => void | Promise<void>;
  onDesktopDragEnd?: () => void;
  onDropFiles?: (files: File[]) => void | Promise<void>;
  onExitMiniMode: () => void;
  onFlushBatch: () => void | Promise<void>;
  onInputActivity: (state: { composing: boolean; hasText: boolean }) => void;
  onInputPinnedChange?: (pinned: boolean) => void;
  onLongPressTalkChange?: (value: boolean) => void;
  onPickAttachments: (kind: ChatAttachmentInput["kind"]) => void;
  onRemoveAttachment: (attachment: ChatAttachmentInput) => void;
  onResolveToolConfirmation: (action: "confirm" | "cancel") => void;
  onSelectOption: (option: ChatOption) => void;
  onSubmit: (textOverride?: string) => void | Promise<void>;
  onToggleScreenShare?: () => void;
  onToggleVideoCall?: () => void;
  options: ChatOption[];
  optionsVisible: boolean;
  playerPortrait?: PlayerPortrait | null;
  previousMessages: string[];
  runtimeFramingForSprite?: (sprite: ChatStageSprite, index: number) => VisualFraming;
  screenShareStarting?: boolean;
  screenSharing?: boolean;
  shortcutDisabled?: boolean;
  spriteReaction?: ChatStageSpriteReaction | null;
  sprites: readonly ChatStageSprite[];
  standaloneDesktopWindow: boolean;
  status: string;
  submitDisabled?: boolean;
  thinkingCharacterName?: string;
  toolConfirmation?: ChatToolConfirmation | null;
  typing: boolean;
  userDisplayName: string;
  videoCallActive?: boolean;
  videoCallStarting?: boolean;
}

export function MiniAvatarStage({
  asrEnabled,
  asrLoading,
  asrRunning,
  attachments,
  autoPlay = false,
  batchEnabled,
  busyText,
  canAdvance,
  dialogCharacterName,
  dialogText,
  dialogVisible,
  dockSide,
  inputDisabled,
  inputValue,
  locked = false,
  longPressTalk = false,
  miniInputShortcut = DEFAULT_MINI_INPUT_SHORTCUT,
  notificationText,
  notificationVisible,
  onAdvance,
  onAutoPlayChange,
  onChangeInput,
  onCommand,
  onDesktopDragEnd,
  onDropFiles,
  onExitMiniMode,
  onFlushBatch,
  onInputActivity,
  onInputPinnedChange,
  onLongPressTalkChange,
  onPickAttachments,
  onRemoveAttachment,
  onResolveToolConfirmation,
  onSelectOption,
  onSubmit,
  onToggleScreenShare,
  onToggleVideoCall,
  options,
  optionsVisible,
  playerPortrait = null,
  previousMessages,
  runtimeFramingForSprite,
  screenShareStarting = false,
  screenSharing = false,
  shortcutDisabled = false,
  spriteReaction,
  sprites,
  standaloneDesktopWindow,
  status,
  submitDisabled = false,
  thinkingCharacterName,
  toolConfirmation,
  typing,
  userDisplayName,
  videoCallActive = false,
  videoCallStarting = false,
}: MiniAvatarStageProps) {
  const { t } = useI18n();
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const previousSpeakerRef = useRef("");
  const plusRootRef = useRef<HTMLDivElement | null>(null);

  const resolvedSpeaker = useMemo(
    () =>
      resolveMiniAvatarSpeaker({
        dialogCharacterName,
        previousSpeakerName: previousSpeakerRef.current,
        sprites,
        thinkingCharacterName,
        userDisplayName,
      }),
    [dialogCharacterName, sprites, thinkingCharacterName, userDisplayName],
  );

  useEffect(() => {
    if (resolvedSpeaker.speakerName) {
      previousSpeakerRef.current = resolvedSpeaker.speakerName;
    }
  }, [resolvedSpeaker.speakerName]);

  const closePlusMenu = useCallback(() => setPlusMenuOpen(false), []);
  useDismissableLayer({ active: plusMenuOpen, onDismiss: closePlusMenu, rootRef: plusRootRef });

  const {
    chatButtonRef,
    focusInputSoon,
    handleInputBarBlur,
    historyIndexRef,
    inputActivityRef,
    inputBarRef,
    inputPinned,
    inputRef,
    markPickingAttachment,
    pinAndFocusInput,
    toggleInputPinned,
    triggerFromShortcut,
    unpinInput,
  } = useMiniAvatarInputPinning({
    attachmentCount: attachments.length,
    hasActiveShortcut: Boolean(normalizeMiniInputShortcut(miniInputShortcut, "")),
    inputDisabled,
    inputValue,
    locked,
    onClosePlusMenu: closePlusMenu,
    onInputPinnedChange,
    previousMessages,
    shortcutDisabled,
  });

  const { formattedInputShortcut } = useMiniAvatarShortcuts({
    locked,
    miniInputShortcut,
    onTrigger: triggerFromShortcut,
    shortcutDisabled,
    standaloneDesktopWindow,
  });

  const isThinking = status === "generating" || status === "initializing";
  const isSpeaking = status === "speaking" || status === "streaming" || typing;
  const ringState = isSpeaking ? "speaking" : isThinking ? "thinking" : asrRunning ? "listening" : "idle";
  const showLiveAsrDraft = asrRunning && Boolean(inputValue.trim());
  const inputVisible = inputPinned || showLiveAsrDraft;
  const trimmedDialog = dialogText.trim();
  const reactionText = spriteReaction?.text?.trim() ?? "";

  const hasMatchingPlayerStageSprite = Boolean(
    playerPortrait?.characterName &&
    sprites.some((sprite) => chatStageSpriteCharacterName(sprite) === playerPortrait.characterName),
  );
  const activePlayerPortrait = playerPortrait?.url && !hasMatchingPlayerStageSprite ? playerPortrait : null;
  const hasInteractiveOptions = optionsVisible && options.length > 0;
  const contentSignature = `${activePlayerPortrait?.characterName ?? resolvedSpeaker.speakerName}\0${trimmedDialog}\0${status}\0${notificationText ?? ""}\0${spriteReaction?.seq ?? 0}`;

  const {
    controlsVisible,
    dismissBubble,
    handleHubBlur,
    handleHubFocus,
    handleHubPointerEnter,
    handleHubPointerLeave,
    hoverBubblePreview,
    idleDismissed,
    restoreBubble,
    showHoverBubblePreview,
  } = useMiniAvatarHoverState({
    canAdvance,
    contentSignature,
    hasInteractiveOptions,
    notificationVisible,
    onDesktopDragEnd,
    plusMenuOpen,
    reactionText,
    status,
    toolConfirmation,
    trimmedDialog,
    typing,
  });

  const handleAvatarAction = useCallback(() => {
    if (typing || canAdvance) {
      onAdvance();
      return;
    }
    if (idleDismissed && (trimmedDialog || reactionText)) {
      restoreBubble();
    }
  }, [canAdvance, idleDismissed, onAdvance, reactionText, restoreBubble, trimmedDialog, typing]);

  const {
    anchorStyle,
    dragActive,
    effectiveDockSide,
    finishAvatarPointer,
    handleAvatarClick,
    handleAvatarPointerDown,
    handleAvatarPointerMove,
    handleDragLeave,
    handleDragOver,
    handleDrop,
  } = useMiniAvatarDrag({
    canDropFiles: Boolean(onDropFiles) && !inputDisabled && !locked,
    dockSide,
    onAvatarClick: handleAvatarAction,
    onDesktopDragEnd,
    onDropFiles,
    onFilesDropped: pinAndFocusInput,
    standaloneDesktopWindow,
  });

  const handleAvatarDoubleClick = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.stopPropagation();
      onExitMiniMode();
    },
    [onExitMiniMode],
  );

  const activeSprite = resolvedSpeaker.sprite;
  const activeSpriteIndex = activeSprite ? sprites.indexOf(activeSprite) : -1;
  const activeVoiceCharacterName = activeSprite
    ? chatStageSpriteCharacterName(activeSprite) ||
      speakerNameFallback(resolvedSpeaker.speakerName, dialogCharacterName, userDisplayName)
    : "";
  const activeFraming = composeMiniAvatarFraming(
    MINI_AVATAR_MODEL_FRAMING,
    activeSprite && activeSpriteIndex >= 0 ? runtimeFramingForSprite?.(activeSprite, activeSpriteIndex) : undefined,
  );
  const speakerLabel =
    activePlayerPortrait?.characterName?.trim() ||
    speakerNameFallback(resolvedSpeaker.speakerName, dialogCharacterName, userDisplayName);

  const bubbleVisible =
    Boolean(toolConfirmation) ||
    hasInteractiveOptions ||
    isThinking ||
    (notificationVisible && Boolean(notificationText?.trim())) ||
    (dialogVisible && Boolean(trimmedDialog) && (!idleDismissed || hoverBubblePreview)) ||
    (!dialogVisible && Boolean(reactionText) && (!idleDismissed || hoverBubblePreview));

  return (
    <section
      aria-label={t("chat.mini.enter")}
      className="mini-avatar-stage"
      data-dock-side={effectiveDockSide}
      data-drag-active={dragActive ? "true" : "false"}
      data-standalone-desktop={standaloneDesktopWindow ? "true" : "false"}
    >
      <div className="mini-avatar-stage__anchor" style={anchorStyle}>
        <div
          className="mini-avatar__hub"
          data-chat-stage-hitbox={controlsVisible ? "true" : undefined}
          data-controls-visible={controlsVisible ? "true" : "false"}
          onBlurCapture={handleHubBlur}
          onDragLeave={handleDragLeave}
          onDragOver={handleDragOver}
          onDrop={handleDrop}
          onFocusCapture={handleHubFocus}
          onPointerEnter={handleHubPointerEnter}
          onPointerLeave={handleHubPointerLeave}
          ref={plusRootRef}
        >
          <div aria-hidden className="mini-avatar__ring" data-state={ringState} />

          <MiniAvatarViewport
            activeFraming={activeFraming}
            activePlayerPortrait={activePlayerPortrait}
            activeSprite={activeSprite}
            activeVoiceCharacterName={activeVoiceCharacterName}
            isSpeaking={isSpeaking}
            isThinking={isThinking}
            onClick={handleAvatarClick}
            onDoubleClick={handleAvatarDoubleClick}
            onPointerCancel={finishAvatarPointer}
            onPointerDown={handleAvatarPointerDown}
            onPointerMove={handleAvatarPointerMove}
            onPointerUp={finishAvatarPointer}
            speakerLabel={speakerLabel}
          />

          <MiniAvatarRadialControls
            asrEnabled={asrEnabled}
            asrLoading={asrLoading}
            asrRunning={asrRunning}
            autoPlay={autoPlay}
            chatButtonRef={chatButtonRef}
            controlsVisible={controlsVisible}
            formattedInputShortcut={formattedInputShortcut}
            inputDisabled={inputDisabled}
            inputPinned={inputPinned}
            locked={locked}
            longPressTalk={longPressTalk}
            onAutoPlayChange={onAutoPlayChange}
            onClosePlusMenu={closePlusMenu}
            onExitMiniMode={onExitMiniMode}
            onLongPressTalkChange={onLongPressTalkChange}
            onPickAttachment={(kind) => {
              closePlusMenu();
              markPickingAttachment();
              pinAndFocusInput();
              onPickAttachments(kind);
            }}
            onPreviewBubble={showHoverBubblePreview}
            onToggleAsr={() => void onCommand({ type: asrEnabled ? "pause-asr" : "resume-asr" })}
            onToggleInputPinned={toggleInputPinned}
            onTogglePlusMenu={() => setPlusMenuOpen((current) => !current)}
            onToggleScreenShare={onToggleScreenShare}
            onToggleVideoCall={onToggleVideoCall}
            plusMenuOpen={plusMenuOpen}
            screenShareStarting={screenShareStarting}
            screenSharing={screenSharing}
            videoCallActive={videoCallActive}
            videoCallStarting={videoCallStarting}
          />
        </div>

        <MiniAvatarSpeechBubble
          bubbleVisible={bubbleVisible}
          busyText={busyText}
          canAdvance={canAdvance}
          dialogVisible={dialogVisible}
          hasInteractiveOptions={hasInteractiveOptions}
          isThinking={isThinking}
          locked={locked}
          notificationText={notificationText}
          notificationVisible={notificationVisible}
          onAdvance={onAdvance}
          onDismiss={dismissBubble}
          onResolveToolConfirmation={onResolveToolConfirmation}
          onSelectOption={onSelectOption}
          options={options}
          reactionText={reactionText}
          speakerLabel={speakerLabel}
          toolConfirmation={toolConfirmation}
          trimmedDialog={trimmedDialog}
          typing={typing}
        />

        {inputVisible ? (
          <MiniAvatarInputBar
            asrRunning={asrRunning}
            attachments={attachments}
            batchEnabled={batchEnabled}
            focusInputSoon={focusInputSoon}
            historyIndexRef={historyIndexRef}
            inputActivityRef={inputActivityRef}
            inputBarRef={inputBarRef}
            inputDisabled={inputDisabled}
            inputPinned={inputPinned}
            inputRef={inputRef}
            inputValue={inputValue}
            locked={locked}
            longPressTalk={longPressTalk}
            onBlurCapture={handleInputBarBlur}
            onChangeInput={onChangeInput}
            onCloseInput={unpinInput}
            onDragLeave={handleDragLeave}
            onDragOver={handleDragOver}
            onDrop={handleDrop}
            onFlushBatch={onFlushBatch}
            onInputActivity={onInputActivity}
            onRemoveAttachment={onRemoveAttachment}
            onSubmit={onSubmit}
            previousMessages={previousMessages}
            submitDisabled={submitDisabled}
          />
        ) : null}
      </div>
    </section>
  );
}
