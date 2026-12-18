import { Crosshair, Maximize2, Minimize2, RotateCcw, User } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from "react";

import { useI18n } from "../../../shared/i18n";
import { mergeTierTokens } from "../../../shared/theme/chat-theme/resolveLayout";
import { resolveChatTheme, type ChatThemeManifest } from "../../../shared/theme/chatTheme";
import { Button } from "../../../shared/ui";
import "../chat-stage.css";
import { DialogLayer, NotificationLayer, OptionsLayer, StatLayer } from "../components/StageLayers";
import { useStageDockMetrics } from "../hooks/useStageDockMetrics";
import { useStageRailMetrics } from "../hooks/useStageRailMetrics";
import { resolveStageAutoScale } from "../dialogViewportLayout";
import { chatStageRuntimeStyle, defaultChatStageRuntimeConfig } from "../runtimeConfig";
import { chatThemeAssetUrl } from "./ChatThemeProvider";
import type { EditableThemeBlock } from "./customizer/EditorSectionsGeneral";
import type { OptionPreviewState } from "./customizer/EditorSectionsInteractive";
import "./customizer/chat-theme-preview.css";
import "./customizer/chat-theme-preview-isolation.css";
import { PreviewModePicker } from "./customizer/PreviewModePicker";
import { PreviewCharacterPicker } from "./customizer/PreviewCharacterPicker";
import { usePreviewCharacter } from "./customizer/usePreviewCharacter";
import { PreviewBackdrop, PreviewInput, PreviewToolbar, PreviewTopTools } from "./customizer/PreviewStageParts";
import { previewSpeakerPortrait } from "./customizer/previewSpeaker";
import { PreviewBackdropPicker } from "./customizer/PreviewBackdropPicker";
import { PREVIEW_DEFAULT_BACKDROP, type PreviewBackdropId } from "./customizer/previewBackdrops";
import { PreviewToolButton } from "./customizer/PreviewToolButton";
import { PreviewViewportSlider } from "./customizer/PreviewViewportSlider";
import {
  PREVIEW_DEFAULT_DESKTOP_STOP,
  PREVIEW_TIER_TARGETS,
  previewSizeAt,
  type PreviewTierRequest,
  type PreviewViewportSize,
} from "./customizer/previewViewportSize";
import { adaptStyleForVirtualViewport } from "./customizer/previewViewportStyle";
import { resolveStageTier } from "../stageTier";
import "../layers/StageLayerHost.css";
import { useControlArtwork } from "./useControlArtwork";

export type ChatThemePreviewMode = "dialog" | "narration" | "options" | "full";
export type StudioSectionId = "metadata" | "global" | EditableThemeBlock | "typewriter";

interface ChatThemePreviewProps {
  activeSection?: StudioSectionId;
  assetThemeId: string;
  manifest: ChatThemeManifest;
  mode: ChatThemePreviewMode;
  onModeChange: (mode: ChatThemePreviewMode) => void;
  onOptionStateChange?: (state: OptionPreviewState) => void;
  onReplayTyping?: () => void;
  onSelectSection?: (section: StudioSectionId) => void;
  optionState?: OptionPreviewState;
  replaySignal?: number;
  resolveAssetUrl?: (relPath: string) => string;
  /** The tier being edited; the preview moves to a size that shows it. A new object asks again. */
  tierRequest?: { tier: PreviewTierRequest } | null;
}

export function ChatThemePreview({
  activeSection = "global",
  assetThemeId,
  manifest,
  mode,
  onModeChange,
  onOptionStateChange,
  onReplayTyping,
  onSelectSection,
  optionState = "normal",
  replaySignal = 0,
  resolveAssetUrl,
  tierRequest = null,
}: ChatThemePreviewProps) {
  const { language, t } = useI18n();
  const fontStyleId = useId();
  const frameRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const toolbarLayerRef = useRef<HTMLDivElement | null>(null);
  const [frameWidth, setFrameWidth] = useState(560);
  const [sizePosition, setSizePosition] = useState(PREVIEW_DEFAULT_DESKTOP_STOP);
  const [fixedSize, setFixedSize] = useState<PreviewViewportSize | null>(null);
  const viewportSpec = fixedSize ?? previewSizeAt(sizePosition);
  const moveSlider = (position: number) => {
    setFixedSize(null);
    setSizePosition(position);
  };
  useEffect(() => {
    if (!tierRequest) {
      return;
    }
    const target = PREVIEW_TIER_TARGETS[tierRequest.tier];
    if ("position" in target) {
      setFixedSize(null);
      setSizePosition(target.position);
    } else {
      setFixedSize(target);
    }
  }, [tierRequest]);
  const viewport = viewportSpec.id;
  const stageTier = viewport === "mobile" ? null : resolveStageTier(viewportSpec);
  const activeTier = viewport === "mobile" ? "phone" : (stageTier ?? "standard");
  const [backdrop, setBackdrop] = useState<PreviewBackdropId>(PREVIEW_DEFAULT_BACKDROP);
  const [showSprite, setShowSprite] = useState(true);
  const character = usePreviewCharacter();
  const previewName = character.speakerName ?? t("chat.theme.customizer.previewName");
  const [inspectEnabled, setInspectEnabled] = useState(true);
  // Enlarged, the preview covers the window so the stage can be shown at (or near) its real size.
  const [expanded, setExpanded] = useState(false);
  const [windowHeight, setWindowHeight] = useState(() => window.innerHeight);

  useEffect(() => {
    if (!expanded) {
      return;
    }
    const syncHeight = () => setWindowHeight(window.innerHeight);
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setExpanded(false);
      }
    };
    syncHeight();
    window.addEventListener("resize", syncHeight);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("resize", syncHeight);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [expanded]);
  const [visibleChars, setVisibleChars] = useState<number | null>(null);

  useEffect(() => {
    const node = frameRef.current;
    if (!node || typeof ResizeObserver === "undefined") {
      return;
    }
    const updateWidth = () => {
      const style = window.getComputedStyle(node);
      const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const usable = node.clientWidth - padX;
      if (usable > 0) {
        setFrameWidth(usable);
      }
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(node);
    return () => observer.disconnect();
  }, [expanded, viewport]);

  const baseResolved = useMemo(() => {
    const resolver = resolveAssetUrl ?? ((rel: string) => chatThemeAssetUrl(assetThemeId, rel));
    return resolveChatTheme(manifest, resolver);
  }, [assetThemeId, manifest, resolveAssetUrl]);

  const resolved = useControlArtwork(baseResolved);
  const maxFrameHeight = expanded ? Math.max(320, windowHeight - 220) : viewport === "mobile" ? 448 : 480;
  const scale = Math.min(
    1,
    Math.max(0.1, Math.min(frameWidth / viewportSpec.width, maxFrameHeight / viewportSpec.height)),
  );
  const scaledWidth = Math.round(viewportSpec.width * scale);
  const scaledHeight = Math.round(viewportSpec.height * scale);

  // The live stage's own runtime style, without user overrides: text tokens, and on a desktop size
  // the whole-UI scale and dialog adaptation the standalone window applies at that size.
  const stageStyle = useMemo(() => {
    const size = { expanded: false, height: viewportSpec.height, width: viewportSpec.width };
    const desktop = viewport !== "mobile";
    return adaptStyleForVirtualViewport(
      chatStageRuntimeStyle(
        defaultChatStageRuntimeConfig,
        { ...resolved.style, ...resolved.tierStyles?.[activeTier] },
        undefined,
        desktop ? size : null,
        desktop ? resolveStageAutoScale(size) : 1,
      ) as typeof resolved.style,
      viewportSpec.width,
      viewportSpec.height,
    );
  }, [activeTier, resolved.style, resolved.tierStyles, viewport, viewportSpec.height, viewportSpec.width]);

  // A theme may bring its own sample line; narration keeps the built-in one.
  const themePreviewText = manifest.previewText?.[language] || manifest.previewText?.zh_CN;
  const fullText =
    mode === "narration"
      ? t("chat.theme.customizer.previewNarrationText")
      : themePreviewText || t("chat.theme.customizer.previewText");

  useEffect(() => {
    setVisibleChars(null);
  }, [manifest, mode]);

  useEffect(() => {
    if (replaySignal <= 0) {
      return;
    }
    let count = 0;
    setVisibleChars(0);
    const intervalMs = Math.max(10, Math.round(1000 / Math.max(1, resolved.typewriter.cps)));
    const timer = window.setInterval(() => {
      count += 1;
      if (count >= fullText.length) {
        setVisibleChars(null);
        window.clearInterval(timer);
      } else {
        setVisibleChars(count);
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [fullText.length, replaySignal, resolved.typewriter.cps]);

  // The same measurements as the live stage, so the toolbar clears the choices and the pills clear the panels.
  useStageDockMetrics(stageRef);
  useStageRailMetrics(stageRef);

  const typing = visibleChars !== null;
  const shownText = typing ? fullText.slice(0, visibleChars) : fullText;
  const tierTokens = mergeTierTokens(manifest.tokens, activeTier) ?? manifest.tokens;
  const inputLayout = tierTokens.input?.layout === "pill" ? "pill" : "default";
  const toolbarPlacement = tierTokens.toolbar?.placement;
  const toolbarReveal = tierTokens.toolbar?.reveal === "hover" ? "hover" : "always";
  const toolbarDetached = toolbarPlacement === "dialog-top" || toolbarPlacement === "input-top";
  const showOptions = mode === "options";
  const isFullScene = mode === "full";

  useLayoutEffect(() => {
    const stage = stageRef.current;
    const toolbar = toolbarLayerRef.current;
    if (!stage || !toolbar || toolbarPlacement !== "input-top") {
      stage?.style.removeProperty("--chat-dialog-toolbar-clearance");
      return;
    }
    const updateClearance = () => {
      const height = Math.max(48, toolbar.offsetHeight);
      stage.style.setProperty(
        "--chat-dialog-toolbar-clearance",
        `calc(var(--chat-dialog-toolbar-layer-bottom) + ${height + 12}px + var(--chat-dialog-toolbar-gap))`,
      );
    };
    updateClearance();
    if (typeof ResizeObserver === "undefined") {
      return () => {
        stage.style.removeProperty("--chat-dialog-toolbar-clearance");
      };
    }
    const observer = new ResizeObserver(updateClearance);
    observer.observe(toolbar);
    return () => {
      observer.disconnect();
      stage.style.removeProperty("--chat-dialog-toolbar-clearance");
    };
  }, [manifest, mode, optionState, toolbarPlacement, viewport]);

  const pickSection = (section: StudioSectionId) => {
    if (inspectEnabled && onSelectSection) {
      onSelectSection(section);
    }
  };

  const handleStageClick = (event: MouseEvent<HTMLElement>) => {
    if (!inspectEnabled || !onSelectSection) {
      return;
    }
    const target = event.target as Element | null;
    if (!target) {
      return;
    }
    if (target.closest(".dialog-layer__name")) {
      onSelectSection("name");
    } else if (target.closest(".dialog-layer")) {
      onSelectSection("dialog");
    } else if (target.closest(".options-layer")) {
      onSelectSection("options");
    }
  };

  const toolbarNode = (
    <PreviewToolbar
      collapse={showOptions}
      mobile={viewport === "mobile"}
      phone={viewport === "mobile"}
      inspectActive={inspectEnabled && activeSection === "toolbar"}
      onCommand={character.onCommand}
      onInspect={() => pickSection("toolbar")}
      outfitCatalog={character.outfitCatalog}
      outfits={character.outfits}
    />
  );

  const scaledStageBoxStyle: CSSProperties = {
    height: `${viewportSpec.height}px`,
    transform: `scale(${scale})`,
    transformOrigin: "top left",
    width: `${viewportSpec.width}px`,
  };

  return (
    <aside
      className="chat-theme-customizer__preview-panel"
      data-expanded={expanded ? "true" : "false"}
      id="chat-theme-preview-panel"
    >
      {resolved.fontFaces ? <style id={`preview-fonts-${fontStyleId}`}>{resolved.fontFaces}</style> : null}

      <div className="chat-theme-customizer__preview-header">
        <div>
          <strong>{t("chat.theme.customizer.preview")}</strong>
          <span>{t("chat.theme.customizer.previewHint")}</span>
        </div>
        <div className="chat-theme-preview__tools" role="group">
          <PreviewToolButton
            active={showSprite}
            icon={<User aria-hidden size={15} />}
            label={t("chat.theme.customizer.spriteToggle")}
            onClick={() => setShowSprite((prev) => !prev)}
          />
          <PreviewToolButton
            active={inspectEnabled}
            icon={<Crosshair aria-hidden size={15} />}
            label={t("chat.theme.customizer.inspectToggle")}
            onClick={() => setInspectEnabled((prev) => !prev)}
          />
          {onReplayTyping ? (
            <PreviewToolButton
              icon={<RotateCcw aria-hidden size={15} />}
              label={t("chat.theme.customizer.typewriterReplay")}
              onClick={onReplayTyping}
            />
          ) : null}
          <PreviewToolButton
            active={expanded}
            icon={expanded ? <Minimize2 aria-hidden size={15} /> : <Maximize2 aria-hidden size={15} />}
            label={t(expanded ? "chat.theme.customizer.previewShrink" : "chat.theme.customizer.previewEnlarge")}
            onClick={() => setExpanded((prev) => !prev)}
          />
        </div>
      </div>

      <div className="chat-theme-preview__controls-bar">
        <div className="chat-theme-preview__controls-group">
          <PreviewModePicker onChange={onModeChange} value={mode} />
          <PreviewCharacterPicker state={character} />
          <PreviewBackdropPicker onChange={setBackdrop} value={backdrop} />
        </div>
      </div>

      <PreviewViewportSlider onChange={moveSlider} position={sizePosition} size={fixedSize} tier={stageTier} />

      {showOptions && onOptionStateChange ? (
        <div className="chat-theme-preview__option-state-bar">
          <span>{t("chat.theme.customizer.optionPreviewState")}:</span>
          {(
            [
              { id: "normal", label: t("chat.theme.customizer.optionStateNormal") },
              { id: "hover", label: t("chat.theme.customizer.optionStateHover") },
              { id: "active", label: t("chat.theme.customizer.optionStateActive") },
            ] as const
          ).map((item) => (
            <button
              aria-pressed={optionState === item.id}
              className={`chat-theme-customizer__pill-btn${optionState === item.id ? " is-active" : ""}`}
              key={item.id}
              onClick={() => onOptionStateChange(item.id)}
              type="button"
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}

      <div
        className="chat-theme-preview__frame"
        data-preview-framed={viewport !== "desktop" ? "true" : "false"}
        ref={frameRef}
      >
        <div
          className="chat-theme-preview__viewport-slot"
          style={{ height: `${scaledHeight}px`, width: `${scaledWidth}px` }}
        >
          <div className="chat-theme-preview__viewport-scaler" style={scaledStageBoxStyle}>
            <div
              className="chat-theme-customizer__preview-stage chat-stage"
              data-background="scene"
              data-desktop-dock={viewport === "mobile" ? "false" : "true"}
              data-phone-layout={viewport === "mobile" ? "true" : "false"}
              data-option-preview-state={optionState}
              data-preview-inspect={inspectEnabled ? "true" : "false"}
              data-preview-inspect-section={inspectEnabled ? activeSection : undefined}
              data-preview-viewport={viewport}
              data-stage-tier={stageTier ?? undefined}
              data-stat-visible={isFullScene ? "true" : "false"}
              onClick={handleStageClick}
              ref={stageRef}
              style={stageStyle as CSSProperties}
            >
              <PreviewBackdrop
                backdrop={backdrop}
                inspectActive={inspectEnabled && activeSection === "global"}
                onSelectGlobal={() => pickSection("global")}
                onSpriteError={character.reportLoadFailure}
                showSprite={showSprite}
                spriteUrl={character.spriteUrl}
              />

              <div aria-hidden className="chat-stage__scrim" />

              <PreviewTopTools
                inspectActive={inspectEnabled && activeSection === "toolbar"}
                onInspect={() => pickSection("toolbar")}
              />

              {isFullScene ? (
                <>
                  <StatLayer
                    stats={[
                      { icon: "heart", label: t("chat.theme.customizer.previewName"), max: 100, value: 82 },
                      { icon: "sparkles", label: t("chat.theme.customizer.previewStatBond"), max: 10, value: 7 },
                    ]}
                  />
                  <NotificationLayer
                    hidden={false}
                    spritesVisible={showSprite}
                    text={t("chat.theme.customizer.previewNotification")}
                  />
                </>
              ) : null}

              <div className="dialog-stack">
                {showOptions ? (
                  <>
                    <OptionsLayer
                      hidden={false}
                      onSelect={() => pickSection("options")}
                      options={[
                        t("chat.theme.customizer.previewOptionOne"),
                        t("chat.theme.customizer.previewOptionTwo"),
                        t("chat.theme.customizer.previewOptionThree"),
                      ]}
                    />
                    {!toolbarDetached ? <div className="dialog-layer__toolbar">{toolbarNode}</div> : null}
                  </>
                ) : (
                  <DialogLayer
                    canAdvance={!typing}
                    characterName={mode === "narration" ? undefined : previewName}
                    hidden={false}
                    onAdvance={() => undefined}
                    readOnly
                    speakerPortrait={previewSpeakerPortrait(
                      showSprite && mode !== "narration",
                      character.spriteUrl,
                      previewName,
                      character.portraitCrop,
                    )}
                    text={shownText}
                    toolbar={toolbarDetached ? undefined : toolbarNode}
                    typing={typing}
                  />
                )}
              </div>

              {toolbarDetached ? (
                <div
                  className="dialog-toolbar-layer"
                  data-locked="true"
                  data-placement={toolbarPlacement === "input-top" ? "input" : toolbarPlacement}
                  data-reveal={toolbarReveal}
                  ref={toolbarLayerRef}
                >
                  {toolbarNode}
                </div>
              ) : null}

              <PreviewInput
                inspectInput={inspectEnabled && activeSection === "input"}
                inspectSend={inspectEnabled && activeSection === "send"}
                layout={inputLayout}
                phone={viewport === "mobile"}
                onInspectInput={() => pickSection("input")}
                onInspectSend={() => pickSection("send")}
              />
            </div>
          </div>
        </div>
      </div>

      <p className="chat-theme-preview__footnote">
        {t("chat.theme.customizer.previewStageHint", {
          height: viewportSpec.height,
          width: viewportSpec.width,
        })}
      </p>
    </aside>
  );
}
