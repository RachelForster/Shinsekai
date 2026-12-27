import { useRef, useState } from "react";
import { MoreVertical, Sparkles, Trash2, Upload } from "lucide-react";

import { useI18n } from "../../shared/i18n";
import type { ChatSnapshot } from "../../shared/platform/types";
import { BottomSheet, BottomSheetAction, Button } from "../../shared/ui";
import type { ChatInitializationService } from "../chat-startup/useChatInitialization";
import { useChatLaunchGuard } from "../chat-startup/useChatLaunchGuard";
import { CastMappingTable } from "../novel-theater/CastMappingTable";
import { NovelNameModeField } from "../novel-theater/NovelNameModeField";
import { NovelStageOptionsStep } from "../novel-theater/NovelStageOptionsStep";
import "../novel-theater/NovelTheaterWizardPage.css";
import {
  MobileSetupCard,
  MobileSetupChoice,
  MobileSetupFact,
  MobileSetupFooter,
  MobileSetupHeading,
  MobileSetupRow,
} from "./MobileSetupChrome";
import { useReturnToChoice } from "./useChatSetupSteps";
import { useNovelChatDraft } from "./useNovelChatDraft";
import "./MobileChatSetup.css";

const MAX_TOC_PREVIEW_ITEMS = 30;

export interface MobileNovelChatSetupProps {
  initializationService?: ChatInitializationService;
  kindLabel: string;
  onBack: () => void;
  onLaunched?: (snapshot: ChatSnapshot) => Promise<void> | void;
  onLaunchStarted?: () => void;
  onNext: () => void;
  onTitleChange: (title: string) => void;
  onTitleSuggest: (title: string) => void;
  step: 2 | 3;
  title: string;
}

/** A novel chat on the phone: step 2 is the book and who plays whom, step 3 the name, the stage options and the start. */
export function MobileNovelChatSetup({
  initializationService,
  kindLabel,
  onBack,
  onLaunched,
  onLaunchStarted,
  onNext,
  onTitleChange,
  onTitleSuggest,
  step,
  title,
}: MobileNovelChatSetupProps) {
  const { t } = useI18n();
  const draft = useNovelChatDraft({ initializationService, onLaunched, onLaunchStarted, onTitleSuggest, title });
  const { runtimeLaunchDisabled } = useChatLaunchGuard();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [menuDocId, setMenuDocId] = useState("");
  const [tocOpen, setTocOpen] = useState(false);
  const [stepError, setStepError] = useState("");
  const menuDoc = draft.documents.data?.find((doc) => doc.manifest.docId === menuDocId);
  const docTitle = draft.activeDocument?.manifest.title ?? "";

  const bookMissing = step === 3 && !draft.documentChosen;
  useReturnToChoice(bookMissing, onBack);

  if (bookMissing) return null;

  if (step === 3) {
    const blockedReason = runtimeLaunchDisabled && !draft.launching ? t("conversation.activeHint") : "";
    return (
      <div className="chat-setup">
        <h2 className="chat-setup__title">{t("conversation.mobile.readyTitle")}</h2>
        <div className="chat-setup-hosted chat-setup-hosted--novel-stage">
          <NovelStageOptionsStep
            activeChapters={draft.activeChapters}
            activeDocId={draft.activeDocId}
            backgroundName={draft.backgroundName}
            backgrounds={draft.backgrounds}
            boundCharactersSummary={draft.boundCharacters}
            dialogFormats={draft.dialogFormats}
            launching={draft.launching}
            mediaSelectionMode={draft.mediaSelectionMode}
            onBack={onBack}
            onBackgroundNameChange={draft.setBackgroundName}
            onLaunch={() => void draft.launch()}
            onMediaSelectionModeChange={draft.setMediaSelectionMode}
            onOutputFormatChange={draft.setOutputFormat}
            onStartChapterIndexChange={draft.setStartChapterIndex}
            onTitleOverrideChange={onTitleChange}
            outputFormat={draft.outputFormat}
            startChapterIndex={draft.startChapterIndex}
            titleOverride={title}
          />
        </div>
        <MobileSetupCard>
          <MobileSetupFact label={t("conversation.mobile.factKind")} value={kindLabel} />
          <MobileSetupFact label={t("conversation.mobile.factNovel")} value={docTitle || "—"} />
          <MobileSetupFact label={t("conversation.mobile.factCast")} value={draft.boundCharacters || "—"} />
        </MobileSetupCard>
        <MobileSetupFooter error={draft.errorText || blockedReason} onBack={onBack}>
          <Button
            disabled={runtimeLaunchDisabled || draft.launching}
            loading={draft.launching}
            onClick={() => void draft.launch()}
            variant="primary"
          >
            {t("conversation.mobile.start")}
          </Button>
        </MobileSetupFooter>
      </div>
    );
  }

  return (
    <div className="chat-setup">
      <h2 className="chat-setup__title">{t("conversation.mobile.novelTitle")}</h2>
      {draft.documents.isPending ? (
        <p className="chat-setup__status" role="status">
          {t("common.loading")}
        </p>
      ) : null}
      {draft.documents.data?.length ? (
        <div aria-label={t("novel.wizard.libraryTitle")} className="chat-setup__choices" role="radiogroup">
          {draft.documents.data.map((doc) => (
            <MobileSetupChoice
              checked={doc.manifest.docId === draft.activeDocId}
              description={t("novel.wizard.docMeta", {
                chapters: doc.manifest.totalChapters,
                chars: doc.manifest.totalChars,
                chunks: doc.manifest.totalChunks,
              })}
              end={
                <button
                  aria-label={t("conversation.mobile.moreFor", { title: doc.manifest.title })}
                  className="chat-setup-choice__more"
                  onClick={() => setMenuDocId(doc.manifest.docId)}
                  type="button"
                >
                  <MoreVertical aria-hidden />
                </button>
              }
              key={doc.manifest.docId}
              label={doc.manifest.title}
              onSelect={() => {
                draft.selectDocument(doc.manifest.docId);
                setStepError("");
              }}
            />
          ))}
        </div>
      ) : draft.documents.isPending ? null : (
        <p className="chat-setup__empty">{t("novel.wizard.libraryEmpty")}</p>
      )}
      <input
        accept=".txt,.md,.markdown,.pdf"
        aria-label={t("novel.wizard.upload")}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) {
            setStepError("");
            draft.importDocument.mutate(file);
          }
        }}
        ref={fileInputRef}
        type="file"
      />
      <MobileSetupCard>
        <MobileSetupRow
          accent
          disabled={draft.importDocument.isPending}
          icon={<Upload />}
          label={t(draft.importDocument.isPending ? "novel.wizard.uploading" : "novel.wizard.upload")}
          onClick={() => fileInputRef.current?.click()}
        />
        {draft.activeDocument ? (
          <button
            aria-expanded={tocOpen}
            className="chat-setup-row"
            onClick={() => setTocOpen((open) => !open)}
            type="button"
          >
            <span className="chat-setup-row__label">{t("novel.wizard.tocPreview")}</span>
            <span className="chat-setup-row__value">{draft.activeChapters.length}</span>
          </button>
        ) : null}
        {draft.activeDocument && tocOpen ? (
          <div className="chat-setup-toc">
            {draft.activeChapters.slice(0, MAX_TOC_PREVIEW_ITEMS).map((chapter) => (
              <div className="chat-setup-toc__item" key={chapter.index}>
                <span className="chat-setup-toc__title">{chapter.title}</span>
                <span className="chat-setup-toc__range">
                  {t("novel.drawer.chapterRange", {
                    end: Math.max(
                      chapter.startChunkIndex + 1,
                      chapter.startChunkIndex + Math.max(1, chapter.chunkCount),
                    ),
                    start: chapter.startChunkIndex + 1,
                  })}
                </span>
              </div>
            ))}
            {draft.activeChapters.length > MAX_TOC_PREVIEW_ITEMS ? (
              <p className="chat-setup__hint">
                {t("novel.wizard.tocMore", { count: draft.activeChapters.length - MAX_TOC_PREVIEW_ITEMS })}
              </p>
            ) : null}
          </div>
        ) : null}
      </MobileSetupCard>
      <p className="chat-setup__hint">{t("novel.wizard.uploadHint")}</p>

      <MobileSetupHeading>{t("novel.wizard.castTitle")}</MobileSetupHeading>
      <p className="chat-setup__hint">{t("novel.wizard.castHint")}</p>
      <div className="chat-setup-hosted chat-setup-hosted--novel-cast">
        <Button
          disabled={!draft.activeDocId || draft.extractCast.isPending}
          icon={<Sparkles aria-hidden className="button__icon" />}
          onClick={() => draft.extractCast.mutate(draft.activeDocId)}
        >
          {t(draft.extractCast.isPending ? "novel.wizard.extractingCast" : "novel.wizard.extractCast")}
        </Button>
        <NovelNameModeField
          disabled={draft.launching}
          hasDuplicateTargets={draft.hasDuplicateTargets}
          onChange={draft.setNameMode}
          value={draft.nameMode}
        />
        <CastMappingTable
          characters={draft.characters}
          disabled={draft.launching}
          onChange={draft.setCastRows}
          rows={draft.castRows}
        />
        {draft.castRows.length ? (
          <Button onClick={() => draft.setCastRows([])}>{t("novel.wizard.skipCasting")}</Button>
        ) : null}
      </div>

      <MobileSetupFooter error={stepError || draft.errorText} onBack={onBack}>
        <Button
          onClick={() => {
            if (!draft.activeDocId) {
              setStepError(t("conversation.mobile.novelRequired"));
              return;
            }
            draft.setErrorText("");
            draft.confirmDocument();
            onNext();
          }}
          variant="primary"
        >
          {t("conversation.next")}
        </Button>
      </MobileSetupFooter>

      <BottomSheet
        closeLabel={t("common.close")}
        onClose={() => setMenuDocId("")}
        open={Boolean(menuDoc)}
        title={menuDoc?.manifest.title}
      >
        <BottomSheetAction
          danger
          disabled={draft.deleteDocument.isPending}
          icon={<Trash2 />}
          label={t("novel.wizard.deleteDoc")}
          onClick={() => {
            draft.deleteDocument.mutate(menuDocId);
            setMenuDocId("");
          }}
        />
      </BottomSheet>
    </div>
  );
}
