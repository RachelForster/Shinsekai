import { useState, type MouseEvent } from "react";

import { useI18n } from "../../../../shared/i18n";
import type { ChatAttachmentInput, ChatTurnOptions, ChatTurnState } from "../../../../shared/platform/types";
import { DialogStageControls } from "../../components/DialogStageControls";
import { InputLayer } from "../../components/InputLayer";
import { TopStageTools } from "../../components/TopStageTools";

const HOSHINA_PREVIEW_SPRITE_URL = new URL(
  "../../../../../../assets/starter/hoshina/hoshina_01_greeting.webp",
  import.meta.url,
).href;

export type PreviewBackdropId = "night" | "daylight" | "sunset" | "transparent";

export function PreviewBackdrop({
  backdrop,
  inspectActive = false,
  onSelectGlobal,
  showSprite,
}: {
  backdrop: PreviewBackdropId;
  inspectActive?: boolean;
  onSelectGlobal?: () => void;
  showSprite: boolean;
}) {
  const [spriteError, setSpriteError] = useState(false);

  return (
    <div
      className={`chat-theme-preview__backdrop chat-theme-preview__backdrop--${backdrop}${
        inspectActive ? " is-inspect-global" : ""
      }`}
      onClick={onSelectGlobal}
    >
      {backdrop === "night" ? (
        <>
          <span aria-hidden className="chat-theme-preview__stars" />
          <span aria-hidden className="chat-theme-preview__moon" />
          <span aria-hidden className="chat-theme-preview__skyline" />
        </>
      ) : null}
      {backdrop !== "transparent" ? <span aria-hidden className="chat-theme-preview__horizon" /> : null}
      {showSprite ? (
        <div aria-hidden className="chat-theme-preview__sprite-wrap">
          {!spriteError ? (
            <img
              alt=""
              className="chat-theme-preview__sprite-img"
              data-preview-character="hoshina"
              onError={() => setSpriteError(true)}
              src={HOSHINA_PREVIEW_SPRITE_URL}
            />
          ) : (
            <span className="chat-theme-preview__sprite-fallback" />
          )}
        </div>
      ) : null}
    </div>
  );
}

const ignore = () => undefined;
const ignoreAsync = async () => undefined;

/** A click on a live stage part picks its editor section and still reaches the part, so it behaves as in a chat. */
function capturePick(pick: (target: Element) => void) {
  return (event: MouseEvent<HTMLElement>) => pick(event.target as Element);
}

/** The live top tools, so the pill in the preview is the one a real chat shows. */
export function PreviewTopTools({ inspectActive, onInspect }: { inspectActive: boolean; onInspect?: () => void }) {
  const { t } = useI18n();
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  const [tokenUsageOpen, setTokenUsageOpen] = useState(false);
  return (
    <div
      className="chat-theme-preview__part"
      data-inspect-ring={inspectActive ? "true" : "false"}
      onClickCapture={capturePick(() => onInspect?.())}
    >
      <TopStageTools
        hidden={false}
        onCloseDesktopWindow={ignoreAsync}
        onOpenPluginPage={ignore}
        onOpenRuntimeMode={ignore}
        onOpenWorkspace={ignore}
        onThemePickerOpenChange={setThemePickerOpen}
        onTokenUsageOpenChange={setTokenUsageOpen}
        standaloneDesktopWindow={false}
        status={t("chat.theme.customizer.previewDialog")}
        themePickerOpen={themePickerOpen}
        tokenUsageAvailable={false}
        tokenUsageOpen={tokenUsageOpen}
        transportMode="websocket"
        transportState="connected"
      />
    </div>
  );
}

const PREVIEW_TURN_OPTIONS: ChatTurnOptions = { batchEnabled: false, batchIdleSeconds: 3, interruptEnabled: true };
const PREVIEW_TURN_STATE: ChatTurnState = {
  enabled: false,
  pendingCount: 0,
  remainingSeconds: null,
  scheduled: false,
  typing: false,
};

/**
 * The live dialog toolbar itself, so the preview shows every button a real chat has. Its switches
 * keep their state here, so pressing one shows what it looks like switched on; nothing is sent.
 */
export function PreviewToolbar({
  collapse = false,
  inspectActive,
  mobile = false,
  onInspect,
}: {
  collapse?: boolean;
  mobile?: boolean;
  inspectActive: boolean;
  onInspect?: () => void;
}) {
  const { t } = useI18n();
  const [auto, setAuto] = useState(false);
  const [locked, setLocked] = useState(true);
  const [configOpen, setConfigOpen] = useState(false);
  const [longPressTalk, setLongPressTalk] = useState(false);
  const [bgmVolume, setBgmVolume] = useState(1);
  const [effectVolume, setEffectVolume] = useState(1);
  const [screenSharing, setScreenSharing] = useState(false);
  const [videoCallActive, setVideoCallActive] = useState(false);
  const [turnOptions, setTurnOptions] = useState(PREVIEW_TURN_OPTIONS);

  return (
    <div
      className={`chat-theme-preview__toolbar${inspectActive ? " chat-theme-preview__inspect-ring" : ""}`}
      onClickCapture={capturePick(() => onInspect?.())}
    >
      <DialogStageControls
        asrEnabled={false}
        auto={auto}
        bgmVolume={bgmVolume}
        closeLabel={t("chat.toolbar.close")}
        collapse={collapse}
        configOpen={configOpen}
        effectVolume={effectVolume}
        hidden={false}
        hideCloseButton
        locked={locked}
        longPressTalk={longPressTalk}
        mobile={mobile}
        onAutoChange={setAuto}
        onBgmVolumeChange={setBgmVolume}
        onCancelBatch={ignore}
        onCloseSurface={ignore}
        onCommand={ignore}
        onConfigOpenChange={setConfigOpen}
        onEffectVolumeChange={setEffectVolume}
        onFlushBatch={ignore}
        onLockedChange={setLocked}
        onLongPressTalkChange={setLongPressTalk}
        onOpenHistory={ignore}
        onOpenPluginPage={ignore}
        onOpenScreenSettings={ignore}
        onToggleScreenShare={() => setScreenSharing((current) => !current)}
        onToggleVideoCall={() => setVideoCallActive((current) => !current)}
        onTurnOptionsChange={setTurnOptions}
        screenSharing={screenSharing}
        showAsrControl={false}
        turnOptions={turnOptions}
        turnState={PREVIEW_TURN_STATE}
        videoCallActive={videoCallActive}
      />
    </div>
  );
}

const NO_ATTACHMENTS: ChatAttachmentInput[] = [];
const NO_MESSAGES: string[] = [];

/** The live input bar, with whatever layout the theme asks for. */
export function PreviewInput({
  inspectInput,
  inspectSend,
  layout,
  onInspectInput,
  phone,
  onInspectSend,
}: {
  inspectInput: boolean;
  inspectSend: boolean;
  layout: "default" | "pill";
  onInspectInput?: () => void;
  onInspectSend?: () => void;
  phone: boolean;
}) {
  const [draft, setDraft] = useState("");
  return (
    <div
      className="chat-theme-preview__part"
      data-inspect-ring={inspectInput ? "true" : "false"}
      data-inspect-send={inspectSend ? "true" : "false"}
      onClickCapture={capturePick((target) => {
        if (target.closest(".input-layer__send, .input-layer__quick-submit")) {
          onInspectSend?.();
        } else {
          onInspectInput?.();
        }
      })}
    >
      <InputLayer
        asrEnabled={false}
        asrLoading={false}
        asrRunning={false}
        attachments={NO_ATTACHMENTS}
        batchEnabled={false}
        disabled={false}
        hidden={false}
        inputLayout={layout}
        onChange={setDraft}
        onCommand={ignore}
        onFlushBatch={ignore}
        onInputActivity={ignore}
        onPickAttachments={ignore}
        onRemoveAttachment={ignore}
        onSubmit={() => setDraft("")}
        phoneRow={phone}
        previousMessages={NO_MESSAGES}
        value={draft}
      />
    </div>
  );
}
