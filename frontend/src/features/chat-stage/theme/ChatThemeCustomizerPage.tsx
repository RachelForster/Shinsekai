import { ArrowLeft, BookOpen, Code2, Download, Eye, Redo2, RotateCcw, Save, Sparkles, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import { useI18n } from "../../../shared/i18n";
import { chatThemeDisplayName } from "../../../shared/theme/chatTheme";
import { Button, IconButton, Select } from "../../../shared/ui";
import { ChatThemeEditor } from "./ChatThemeEditor";
import { ChatThemePreview, type ChatThemePreviewMode, type StudioSectionId } from "./ChatThemePreview";
import { AiThemeDialog } from "./customizer/AiThemeDialog";
import { ThemeGuideDialog } from "./customizer/ThemeGuideDialog";
import { ThemeJsonDialog } from "./customizer/ThemeJsonDialog";
import type { OptionPreviewState } from "./customizer/EditorSectionsInteractive";
import type { PreviewTierRequest } from "./customizer/previewViewportSize";
import "./chat-theme-customizer-page.css";
import "./chat-theme-customizer-phone.css";
import { useChatThemeCustomizer } from "./useChatThemeCustomizer";

export function ChatThemeCustomizerPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { language, t } = useI18n();
  const initialThemeParam = searchParams.get("theme") ?? undefined;

  const [activeSection, setActiveSection] = useState<StudioSectionId>("global");
  const [previewMode, setPreviewMode] = useState<ChatThemePreviewMode>("dialog");
  const [previewTier, setPreviewTier] = useState<{ tier: PreviewTierRequest } | null>(null);
  const [optionState, setOptionState] = useState<OptionPreviewState>("normal");
  const [aiOpen, setAiOpen] = useState(false);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [replaySignal, setReplaySignal] = useState(0);
  const pageRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);

  const customizer = useChatThemeCustomizer(initialThemeParam);

  useEffect(() => {
    const pageEl = pageRef.current;
    const headerEl = headerRef.current;
    if (!pageEl || !headerEl) {
      return;
    }
    const updateOffset = () => {
      pageEl.style.setProperty("--customizer-header-offset", `${Math.ceil(headerEl.offsetHeight + 24)}px`);
    };
    updateOffset();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(updateOffset);
    observer.observe(headerEl);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        customizer.undo();
      } else if ((key === "z" && event.shiftKey) || key === "y") {
        event.preventDefault();
        customizer.redo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [customizer]);

  const handleSelectSection = (section: StudioSectionId) => {
    setActiveSection(section);
    if (section === "options") {
      setPreviewMode("options");
    } else if ((section === "dialog" || section === "name" || section === "typewriter") && previewMode === "options") {
      setPreviewMode("dialog");
    }
  };

  const handleOptionStateChange = (nextState: OptionPreviewState) => {
    setOptionState(nextState);
    if (previewMode !== "options") {
      setPreviewMode("options");
    }
  };

  return (
    <div className="page chat-theme-customizer-page" ref={pageRef}>
      <header className="page__header chat-theme-customizer-page__header" ref={headerRef}>
        <div className="chat-theme-customizer-page__heading">
          <IconButton
            className="chat-theme-customizer-page__back"
            label={t("chat.theme.customizer.back")}
            onClick={() => navigate("/settings/system/chat-themes")}
          >
            <ArrowLeft aria-hidden className="icon-button__icon" />
          </IconButton>
          <div>
            <h1 className="page__title">{t("chat.theme.customizer.title")}</h1>
            <p>{t("chat.theme.customizer.description")}</p>
          </div>
        </div>

        <div className="chat-theme-customizer-page__actions">
          <Button
            className="chat-theme-customizer__compact-btn"
            disabled={!customizer.sourceReady || !customizer.canUndo || customizer.saving}
            icon={<Undo2 aria-hidden className="button__icon" />}
            onClick={customizer.undo}
          >
            {t("chat.theme.customizer.undo")}
          </Button>
          <Button
            className="chat-theme-customizer__compact-btn"
            disabled={!customizer.sourceReady || !customizer.canRedo || customizer.saving}
            icon={<Redo2 aria-hidden className="button__icon" />}
            onClick={customizer.redo}
          >
            {t("chat.theme.customizer.redo")}
          </Button>
          <Button
            className="chat-theme-customizer__compact-btn"
            disabled={!customizer.sourceReady || !customizer.draft || customizer.saving}
            icon={<Sparkles aria-hidden className="button__icon" />}
            onClick={() => setAiOpen(true)}
          >
            {t("chat.theme.customizer.aiAction")}
          </Button>
          <Button
            className="chat-theme-customizer__compact-btn"
            disabled={!customizer.sourceReady || !customizer.draft || customizer.saving}
            icon={<Code2 aria-hidden className="button__icon" />}
            onClick={() => setJsonOpen(true)}
          >
            {t("chat.theme.customizer.jsonAction")}
          </Button>
          <Button
            className="chat-theme-customizer__compact-btn"
            icon={<BookOpen aria-hidden className="button__icon" />}
            onClick={() => setGuideOpen(true)}
          >
            {t("chat.theme.customizer.guideAction")}
          </Button>
          <Button
            className="chat-theme-customizer__compact-btn"
            disabled={
              !customizer.sourceReady ||
              customizer.isNewTheme ||
              customizer.dirty ||
              customizer.exporting ||
              customizer.saving
            }
            icon={<Download aria-hidden className="button__icon" />}
            loading={customizer.exporting}
            onClick={() => void customizer.exportZip()}
          >
            {customizer.exporting ? t("chat.theme.customizer.exporting") : t("chat.theme.customizer.exportZip")}
          </Button>
          <Button
            className="chat-theme-customizer__compact-btn"
            disabled={!customizer.sourceReady || !customizer.dirty || customizer.saving}
            icon={<RotateCcw aria-hidden className="button__icon" />}
            onClick={customizer.reset}
          >
            {t("chat.theme.customizer.reset")}
          </Button>
          <Button
            className="chat-theme-customizer__compact-btn"
            disabled={
              !customizer.sourceReady ||
              !customizer.draft ||
              customizer.invalid ||
              !customizer.dirty ||
              customizer.loading ||
              customizer.saving
            }
            icon={<Save aria-hidden className="button__icon" />}
            loading={customizer.saving}
            onClick={() => void customizer.save()}
            variant="primary"
          >
            {t("common.saveApply")}
          </Button>
        </div>
      </header>

      <section className="chat-theme-customizer__source-bar">
        <label>
          <span>{t("chat.theme.customizer.baseTheme")}</span>
          <Select
            aria-label={t("chat.theme.customizer.baseTheme")}
            disabled={customizer.saving}
            onChange={(event) => customizer.setSourceId(event.target.value)}
            value={customizer.sourceId}
          >
            {customizer.themes.map((item) => (
              <option key={item.id} value={item.id}>
                {chatThemeDisplayName(item, language)} ·{" "}
                {t(item.source === "builtin" ? "chat.theme.sourceBuiltin" : "chat.theme.sourceUser")}
              </option>
            ))}
          </Select>
        </label>
        <p>{t(customizer.isNewTheme ? "chat.theme.customizer.cloneHint" : "chat.theme.customizer.editHint")}</p>
        <Button
          className="chat-theme-customizer__compact-btn chat-theme-customizer__jump-preview"
          icon={<Eye aria-hidden className="button__icon" />}
          onClick={() => {
            const target = document.getElementById("chat-theme-preview-panel");
            const header = headerRef.current;
            const scroller = target?.closest(".app-shell__content");
            if (target && header && scroller instanceof HTMLElement) {
              const delta = target.getBoundingClientRect().top - header.getBoundingClientRect().bottom - 14;
              scroller.scrollTo({ behavior: "smooth", top: Math.max(0, scroller.scrollTop + delta) });
            } else {
              target?.scrollIntoView({ behavior: "smooth", block: "start" });
            }
          }}
          variant="ghost"
        >
          {t("chat.theme.customizer.jumpToPreview")}
        </Button>
      </section>

      {customizer.loadError ? <div className="chat-theme-customizer__error">{customizer.loadError}</div> : null}
      {customizer.loading || !customizer.draft ? (
        <div className="chat-theme-customizer__loading">{t("chat.theme.customizer.loading")}</div>
      ) : (
        <div className="chat-theme-customizer__workspace">
          <ChatThemeEditor
            activeSection={activeSection}
            draft={customizer.draft}
            duplicateId={customizer.duplicateId}
            existingAssets={customizer.existingAssets}
            idError={customizer.idError}
            isNewTheme={customizer.isNewTheme}
            modifiedSections={customizer.modifiedSections}
            nameError={customizer.nameError}
            onActiveSectionChange={handleSelectSection}
            onClearBlockFields={customizer.clearBlockFields}
            onClearGlobalFields={customizer.clearGlobalFields}
            onClearTypewriterFields={customizer.clearTypewriterFields}
            onEditTierChange={(tier) => setPreviewTier(tier === "base" ? null : { tier })}
            onOptionStateChange={handleOptionStateChange}
            onPatchBlock={customizer.patchBlock}
            onPatchFonts={customizer.patchFonts}
            onPatchGlobal={customizer.patchGlobal}
            onPatchManifest={customizer.patchManifest}
            onPatchTypewriter={customizer.patchTypewriter}
            onReplayTyping={() => setReplaySignal((prev) => prev + 1)}
            onResetSection={customizer.resetSection}
            onStageUploadAsset={customizer.stageUploadAsset}
            optionState={optionState}
            pendingAssets={customizer.pendingAssets}
            resolveAssetUrl={customizer.resolvePreviewAssetUrl}
          />
          <ChatThemePreview
            activeSection={activeSection}
            assetThemeId={customizer.assetThemeId}
            manifest={customizer.draft}
            mode={previewMode}
            onModeChange={setPreviewMode}
            onOptionStateChange={handleOptionStateChange}
            onReplayTyping={() => setReplaySignal((prev) => prev + 1)}
            onSelectSection={handleSelectSection}
            optionState={optionState}
            replaySignal={replaySignal}
            resolveAssetUrl={customizer.resolvePreviewAssetUrl}
            tierRequest={previewTier}
          />
        </div>
      )}

      <AiThemeDialog
        draft={customizer.draft}
        isNewTheme={customizer.isNewTheme}
        onApplyManifest={customizer.importManifest}
        onClose={() => setAiOpen(false)}
        open={aiOpen}
      />

      <ThemeJsonDialog
        draft={customizer.draft}
        onApplyManifest={customizer.importManifest}
        onClose={() => setJsonOpen(false)}
        open={jsonOpen}
      />
      <ThemeGuideDialog onClose={() => setGuideOpen(false)} open={guideOpen} />
    </div>
  );
}
