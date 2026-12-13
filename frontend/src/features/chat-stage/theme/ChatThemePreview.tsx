import { Crosshair, Maximize2, Minimize2, Monitor, RotateCcw, Smartphone, Tablet, User } from "lucide-react";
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
import { resolveChatTheme, type ChatThemeManifest } from "../../../shared/theme/chatTheme";
import { Button, SegmentedTabs } from "../../../shared/ui";
import "../chat-stage.css";
import { DialogLayer, NotificationLayer, OptionsLayer, StatLayer } from "../components/StageLayers";
import { useStageDockMetrics } from "../hooks/useStageDockMetrics";
import { useStageRailMetrics } from "../hooks/useStageRailMetrics";
import { chatStageRuntimeTextStyle } from "../runtimeTextStyle";
import { chatThemeAssetUrl } from "./ChatThemeProvider";
import type { EditableThemeBlock } from "./customizer/EditorSectionsGeneral";
import type { OptionPreviewState } from "./customizer/EditorSectionsInteractive";
import "./customizer/chat-theme-preview.css";
import "./customizer/chat-theme-preview-isolation.css";
import {
  PreviewBackdrop,
  PreviewInput,
  PreviewToolbar,
  PreviewTopTools,
  type PreviewBackdropId,
} from "./customizer/PreviewStageParts";
import {
  PREVIEW_VIEWPORTS,
  adaptStyleForVirtualViewport,
  type PreviewViewportId,
} from "./customizer/previewViewportStyle";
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
}: ChatThemePreviewProps) {
  const { t } = useI18n();
  const fontStyleId = useId();
  const frameRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const toolbarLayerRef = useRef<HTMLDivElement | null>(null);
  const [frameWidth, setFrameWidth] = useState(560);
  const [viewport, setViewport] = useState<PreviewViewportId>("desktop");
  const [backdrop, setBackdrop] = useState<PreviewBackdropId>("night");
  const [showSprite, setShowSprite] = useState(true);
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
  const viewportSpec = PREVIEW_VIEWPORTS[viewport];
  const maxFrameHeight = expanded ? Math.max(320, windowHeight - 220) : viewport === "mobile" ? 448 : 480;
  const scale = Math.min(
    1,
    Math.max(0.24, Math.min(frameWidth / viewportSpec.width, maxFrameHeight / viewportSpec.height)),
  );
  const scaledWidth = Math.round(viewportSpec.width * scale);
  const scaledHeight = Math.round(viewportSpec.height * scale);

  // Bind theme text tokens (alignment, size, weight…) exactly like the live stage does, without user overrides.
  const stageStyle = useMemo(
    () =>
      adaptStyleForVirtualViewport(
        { ...resolved.style, ...chatStageRuntimeTextStyle() },
        viewportSpec.width,
        viewportSpec.height,
      ),
    [resolved.style, viewportSpec.height, viewportSpec.width],
  );

  const fullText =
    mode === "narration" ? t("chat.theme.customizer.previewNarrationText") : t("chat.theme.customizer.previewText");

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
  const inputLayout = manifest.tokens.input?.layout === "pill" ? "pill" : "default";
  const toolbarPlacement = manifest.tokens.toolbar?.placement;
  const toolbarReveal = manifest.tokens.toolbar?.reveal === "hover" ? "hover" : "always";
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
      inspectActive={inspectEnabled && activeSection === "toolbar"}
      onInspect={() => pickSection("toolbar")}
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
        <SegmentedTabs
          ariaLabel={t("chat.theme.customizer.preview")}
          items={[
            { id: "dialog", label: t("chat.theme.customizer.previewDialog") },
            { id: "narration", label: t("chat.theme.customizer.previewModeNarration") },
            { id: "options", label: t("chat.theme.customizer.previewOptions") },
            { id: "full", label: t("chat.theme.customizer.previewModeFull") },
          ]}
          onChange={onModeChange}
          value={mode}
          variant="pills"
        />
      </div>

      <div className="chat-theme-preview__controls-bar">
        <div className="chat-theme-preview__control-group" role="group">
          {(
            [
              { Icon: Monitor, id: "desktop", label: t("chat.theme.customizer.viewportDesktop") },
              { Icon: Tablet, id: "compact", label: t("chat.theme.customizer.viewportCompact") },
              { Icon: Smartphone, id: "mobile", label: t("chat.theme.customizer.viewportMobile") },
            ] as const
          ).map(({ Icon, id, label }) => (
            <button
              aria-pressed={viewport === id}
              className={`chat-theme-customizer__pill-btn${viewport === id ? " is-active" : ""}`}
              key={id}
              onClick={() => setViewport(id)}
              type="button"
            >
              <Icon aria-hidden size={12} />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="chat-theme-preview__control-group" role="group">
          {(
            [
              { id: "night", label: t("chat.theme.customizer.backdropNight") },
              { id: "daylight", label: t("chat.theme.customizer.backdropDaylight") },
              { id: "sunset", label: t("chat.theme.customizer.backdropSunset") },
              { id: "transparent", label: t("chat.theme.customizer.backdropTransparent") },
            ] as const
          ).map((item) => (
            <button
              aria-pressed={backdrop === item.id}
              className={`chat-theme-customizer__pill-btn${backdrop === item.id ? " is-active" : ""}`}
              key={item.id}
              onClick={() => setBackdrop(item.id)}
              type="button"
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="chat-theme-preview__control-group">
          <button
            aria-pressed={showSprite}
            className={`chat-theme-customizer__pill-btn${showSprite ? " is-active" : ""}`}
            onClick={() => setShowSprite((prev) => !prev)}
            type="button"
          >
            <User aria-hidden size={12} />
            <span>{t("chat.theme.customizer.spriteToggle")}</span>
          </button>
          <button
            aria-pressed={expanded}
            className={`chat-theme-customizer__pill-btn${expanded ? " is-active" : ""}`}
            onClick={() => setExpanded((prev) => !prev)}
            type="button"
          >
            {expanded ? <Minimize2 aria-hidden size={12} /> : <Maximize2 aria-hidden size={12} />}
            <span>{t(expanded ? "chat.theme.customizer.previewShrink" : "chat.theme.customizer.previewEnlarge")}</span>
          </button>
          <button
            aria-pressed={inspectEnabled}
            className={`chat-theme-customizer__pill-btn${inspectEnabled ? " is-active" : ""}`}
            onClick={() => setInspectEnabled((prev) => !prev)}
            type="button"
          >
            <Crosshair aria-hidden size={12} />
            <span>{t("chat.theme.customizer.inspectToggle")}</span>
          </button>
          {onReplayTyping ? (
            <Button
              className="chat-theme-customizer__compact-btn"
              icon={<RotateCcw aria-hidden className="button__icon" />}
              onClick={onReplayTyping}
            >
              {t("chat.theme.customizer.typewriterReplay")}
            </Button>
          ) : null}
        </div>
      </div>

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
              data-background={backdrop === "transparent" ? "transparent" : "scene"}
              data-desktop-dock={viewport === "mobile" ? "false" : "true"}
              data-phone-layout={viewport === "mobile" ? "true" : "false"}
              data-option-preview-state={optionState}
              data-preview-inspect={inspectEnabled ? "true" : "false"}
              data-preview-inspect-section={inspectEnabled ? activeSection : undefined}
              data-preview-viewport={viewport}
              data-stat-visible={isFullScene ? "true" : "false"}
              onClick={handleStageClick}
              ref={stageRef}
              style={stageStyle as CSSProperties}
            >
              <PreviewBackdrop
                backdrop={backdrop}
                inspectActive={inspectEnabled && activeSection === "global"}
                onSelectGlobal={() => pickSection("global")}
                showSprite={showSprite}
              />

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
                    characterName={mode === "narration" ? undefined : t("chat.theme.customizer.previewName")}
                    hidden={false}
                    onAdvance={() => undefined}
                    readOnly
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
