import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { AlertCircle, RotateCcw, Save } from "lucide-react";

import type { Character } from "../../../entities/config/types";
import { useI18n } from "../../../shared/i18n";
import { getCharacterDisplayName } from "../../../shared/playerCharacterOptions";
import { PluginSlot } from "../../../shared/plugin/PluginSlot";
import {
  AlertDialog,
  AsyncButton,
  Button,
  EmptyState,
  MobileTopBarSlot,
  PageSectionHost,
  resolveVisibleSections,
  type PageSectionDescriptor,
} from "../../../shared/ui";
import { CharacterImportGuideBanner } from "../CharacterImportGuideBanner";
import type { CharacterPageContext, CharacterSectionSlot } from "../characterContext";
import { CharacterMobileActions } from "./CharacterMobileActions";
import {
  CHARACTER_MOBILE_TABS,
  CHARACTER_MOBILE_TAB_LABEL_KEYS,
  characterMobileTabForSection,
  type CharacterMobileTab,
} from "./characterMobileTabs";
import { useLeaveQuestion } from "./useLeaveQuestion";
import { useUnsavedRelationRows } from "./useUnsavedRelationRows";
import "./CharacterMobileDetail.css";
import "./character-mobile-sections.css";

type CharacterSection = PageSectionDescriptor<CharacterPageContext, CharacterSectionSlot>;

interface CharacterMobileDetailProps {
  /** The saved character on show; none while a new one is being filled in. */
  character?: Character;
  ctx: CharacterPageContext;
  onSelectTab: (tab: CharacterMobileTab) => void;
  sections: readonly CharacterSection[];
  tab: CharacterMobileTab;
}

/** One character on the phone: its name and save state in the title bar, and its sections under five tabs. */
export function CharacterMobileDetail({ character, ctx, onSelectTab, sections, tab }: CharacterMobileDetailProps) {
  const { t } = useI18n();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pendingIdentity = ctx.nameDirty || ctx.spritePrefixDirty;
  const unsavedRelations = useUnsavedRelationRows(rootRef);
  const { ask, cancelLeave, confirmLeave, leaving } = useLeaveQuestion(unsavedRelations);
  // The sprite workshop takes the place of this screen, and of the relation rows on it.
  const sectionCtx = unsavedRelations ? { ...ctx, openSpriteGeneration: () => ask(ctx.openSpriteGeneration) } : ctx;

  const sectionsByTab = useMemo(() => {
    const grouped = new Map<CharacterMobileTab, CharacterSection[]>(CHARACTER_MOBILE_TABS.map((id) => [id, []]));
    for (const section of sections) {
      grouped.get(characterMobileTabForSection(section.id))?.push(section);
    }
    return grouped;
  }, [sections]);

  useEffect(() => {
    rootRef.current?.closest(".content-outlet")?.scrollTo({ top: 0 });
  }, [tab]);

  let status: string;
  if (!character) {
    status = t("character.mobile.status.unsaved");
  } else if (ctx.autoSavePhase === "error") {
    status = t("autosave.failed");
  } else if (ctx.autoSavePhase === "saving") {
    status = t("autosave.saving");
  } else if (ctx.autoSavePhase === "pending") {
    status = t("autosave.pending");
  } else if (pendingIdentity) {
    status = t("identity.pendingBadge");
  } else if (unsavedRelations) {
    status = t("character.mobile.status.relationsUnsaved");
  } else {
    status = t(ctx.autoSavePhase === "saved" ? "autosave.saved" : "autosave.idle");
  }

  const emptyPanel = (id: CharacterMobileTab): ReactNode =>
    id === "voice" ? (
      <EmptyState body={t("character.mobile.voice.emptyBody")} title={t("character.mobile.voice.emptyTitle")} />
    ) : null;

  return (
    <div
      className="character-mobile-detail"
      data-creating={character ? undefined : "true"}
      data-tab={tab}
      ref={rootRef}
    >
      <MobileTopBarSlot slot="title">
        <h1 className="character-mobile-bar__name">
          {character ? getCharacterDisplayName(character) : t("character.mobile.add.create")}
        </h1>
        <span className="character-mobile-bar__status" role="status">
          {status}
        </span>
      </MobileTopBarSlot>
      {character ? (
        <CharacterMobileActions
          busy={ctx.aiActionPending || ctx.identitySavingField !== null || ctx.selfPersonaReset.pending}
          character={character}
          exportPending={ctx.exportPending}
          key={character.id ?? "saved"}
          onDelete={ctx.requestCharacterDelete}
          onExport={ctx.exportCurrentCharacter}
          onResetPersona={ctx.selfPersonaReset.request}
        />
      ) : null}

      <div aria-label={t("character.mobile.tabs")} className="character-mobile-tabs" role="tablist">
        {CHARACTER_MOBILE_TABS.map((id) => (
          <button
            aria-controls={`character-mobile-panel-${id}`}
            aria-selected={id === tab}
            className="character-mobile-tabs__tab"
            id={`character-mobile-tab-${id}`}
            key={id}
            onClick={() => onSelectTab(id)}
            role="tab"
            type="button"
          >
            {t(CHARACTER_MOBILE_TAB_LABEL_KEYS[id])}
          </button>
        ))}
      </div>

      {character && ctx.autoSavePhase === "error" ? (
        <div className="character-mobile-detail__save-error" role="alert">
          <AlertCircle aria-hidden className="character-mobile-detail__save-error-icon" />
          <span className="character-mobile-detail__save-error-text">{ctx.autoSaveError || t("autosave.failed")}</span>
          <Button icon={<RotateCcw aria-hidden className="button__icon" />} onClick={ctx.autoSaveRetry}>
            {t("common.retry")}
          </Button>
        </div>
      ) : null}
      <CharacterImportGuideBanner
        guide={ctx.importGuide && ctx.importGuide.characterName === character?.name ? ctx.importGuide : null}
        onDismiss={() => ctx.dismissImportGuide?.()}
        onOpenSpriteWorkshop={sectionCtx.openSpriteGeneration}
      />

      {CHARACTER_MOBILE_TABS.map((id) => {
        const tabSections = sectionsByTab.get(id) ?? [];
        return (
          <div
            aria-labelledby={`character-mobile-tab-${id}`}
            className="character-mobile-detail__panel"
            hidden={id !== tab}
            id={`character-mobile-panel-${id}`}
            key={id}
            role="tabpanel"
          >
            {id === "profile" ? (
              <div className="character-mobile-detail__plugin-actions">
                <PluginSlot
                  context={{ entityId: character?.name, entityType: "character", page: "character" }}
                  maxInline={2}
                  slot="character-header-actions"
                />
              </div>
            ) : null}
            {resolveVisibleSections(tabSections, ctx).length ? (
              <PageSectionHost ctx={sectionCtx} sections={tabSections} />
            ) : (
              emptyPanel(id)
            )}
          </div>
        );
      })}

      {character ? null : (
        <AsyncButton
          className="mobile-primary-action character-mobile-detail__create"
          icon={<Save aria-hidden className="button__icon" />}
          loading={ctx.savePending}
          onClick={ctx.saveDraft}
          variant="primary"
        >
          {t("common.create")}
        </AsyncButton>
      )}

      <AlertDialog
        body={t("character.mobile.relationsLeave.body")}
        cancelLabel={t("character.mobile.relationsLeave.stay")}
        closeLabel={t("common.close")}
        confirmLabel={t("character.mobile.relationsLeave.confirm")}
        onCancel={cancelLeave}
        onConfirm={confirmLeave}
        open={leaving}
        title={t("character.mobile.relationsLeave.title")}
      />
    </div>
  );
}
