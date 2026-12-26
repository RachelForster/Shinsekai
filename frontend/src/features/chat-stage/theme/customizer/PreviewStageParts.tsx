import { previewBackdropUrl, type PreviewBackdropId } from "./previewBackdrops";
import { useState, type MouseEvent } from "react";

import { useI18n } from "../../../../shared/i18n";
import type {
  CharacterOutfitCatalogEntry,
  CharacterOutfitState,
  ChatAttachmentInput,
  ChatCommand,
  ChatStat,
  ChatTurnOptions,
  ChatTurnState,
} from "../../../../shared/platform/types";
import { DialogStageControls } from "../../components/DialogStageControls";
import { InputLayer } from "../../components/InputLayer";
import { PhoneStageTopBar } from "../../components/PhoneStageTopBar";
import { TopStageTools } from "../../components/TopStageTools";

export const HOSHINA_PREVIEW_SPRITE_URL = new URL(
  "../../../../../../assets/starter/hoshina/hoshina_01_greeting.webp",
  import.meta.url,
).href;

export function PreviewBackdrop({
  backdrop,
  inspectActive = false,
  onSelectGlobal,
  onSpriteError,
  showSprite,
  spriteUrl,
}: {
  backdrop: PreviewBackdropId;
  inspectActive?: boolean;
  onSelectGlobal?: () => void;
  /** Called when the chosen character's picture cannot be loaded, so the built-in one takes over. */
  onSpriteError?: () => void;
  showSprite: boolean;
  /** The chosen character's picture; without it the built-in character stands in. */
  spriteUrl?: string | null;
}) {
  const [spriteError, setSpriteError] = useState(false);

  return (
    <div
      className={`chat-theme-preview__backdrop${inspectActive ? " is-inspect-global" : ""}`}
      data-backdrop={backdrop}
      onClick={onSelectGlobal}
    >
      <img alt="" aria-hidden className="chat-theme-preview__backdrop-img" src={previewBackdropUrl(backdrop)} />
      {showSprite ? (
        <div aria-hidden className="chat-theme-preview__sprite-wrap">
          {!spriteError ? (
            <img
              alt=""
              className="chat-theme-preview__sprite-img"
              data-preview-character={spriteUrl ? "custom" : "hoshina"}
              onError={() => (spriteUrl ? onSpriteError?.() : setSpriteError(true))}
              src={spriteUrl ?? HOSHINA_PREVIEW_SPRITE_URL}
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

/** The live top of the stage, so the preview shows what a real chat shows: the tools, or the phone's bar. */
export function PreviewTopTools({
  inspectActive,
  name,
  onInspect,
  phone = false,
  stats = [],
}: {
  inspectActive: boolean;
  name?: string;
  onInspect?: () => void;
  phone?: boolean;
  stats?: readonly ChatStat[];
}) {
  const { t } = useI18n();
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  const [tokenUsageOpen, setTokenUsageOpen] = useState(false);
  return (
    <div
      className="chat-theme-preview__part"
      data-inspect-ring={inspectActive ? "true" : "false"}
      onClickCapture={capturePick(() => onInspect?.())}
    >
      {phone ? (
        <PhoneStageTopBar
          hidden={false}
          name={name}
          onBack={ignore}
          stats={stats}
          status={t("chat.theme.customizer.previewDialog")}
        />
      ) : (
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
      )}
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
  phone = false,
  onCommand = ignore,
  onInspect,
  outfitCatalog,
  outfits,
}: {
  collapse?: boolean;
  /** The chosen character's outfits, so the toolbar's own outfit button works in the preview. */
  onCommand?: (command: ChatCommand) => void;
  outfitCatalog?: Record<string, CharacterOutfitCatalogEntry>;
  outfits?: Record<string, CharacterOutfitState>;
  mobile?: boolean;
  /** Phone layout: the toolbar is the row of icons under the input field. */
  phone?: boolean;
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
        onCommand={onCommand}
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
        outfitCatalog={outfitCatalog}
        outfits={outfits}
        phoneBar={phone ? PREVIEW_PHONE_BAR : undefined}
        screenSharing={screenSharing}
        showAsrControl={false}
        turnOptions={turnOptions}
        turnState={PREVIEW_TURN_STATE}
        videoCallActive={videoCallActive}
      />
    </div>
  );
}

const PREVIEW_PHONE_BAR = { attachments: { onPick: ignore, onTakePhoto: ignore }, voice: true };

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
