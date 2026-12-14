import { RotateCcw } from "lucide-react";
import { useState } from "react";

import { useI18n } from "../../../shared/i18n";
import type {
  ChatThemeAssetEntry,
  ChatThemeElementBlock,
  ChatThemeFontFace,
  ChatThemeManifest,
  ChatThemeTokens,
} from "../../../shared/theme/chatTheme";
import { Button, TextInput } from "../../../shared/ui";
import type { StudioSectionId } from "./ChatThemePreview";
import type { PendingThemeAsset } from "./customizer/AssetFields";
import { DialogSection } from "./customizer/EditorSectionDialog";
import { InputSection, SendSection, ToolbarSection, TypewriterSection } from "./customizer/EditorSectionsControls";
import {
  GlobalSection,
  MetadataSection,
  type EditableThemeBlock,
  type EditorSectionContextProps,
} from "./customizer/EditorSectionsGeneral";
import { NameSection, OptionsSection, type OptionPreviewState } from "./customizer/EditorSectionsInteractive";
import { PlacementFields } from "./customizer/PlacementFields";
import {
  clearTierBlockFields,
  draftAtTier,
  patchTierBlock,
  tierOverrideCount,
  type EditTier,
} from "./customizer/tierEditing";
import { PanelSection, StatusSection, TopToolsSection } from "./customizer/EditorSectionsStatus";

interface SectionNavItem {
  id: StudioSectionId;
  labelKey: Parameters<ReturnType<typeof useI18n>["t"]>[0];
}

const SECTION_ITEMS: readonly SectionNavItem[] = [
  { id: "global", labelKey: "chat.theme.customizer.sectionGlobal" },
  { id: "dialog", labelKey: "chat.theme.customizer.sectionDialog" },
  { id: "name", labelKey: "chat.theme.customizer.sectionName" },
  { id: "options", labelKey: "chat.theme.customizer.sectionOptions" },
  { id: "input", labelKey: "chat.theme.customizer.sectionInput" },
  { id: "send", labelKey: "chat.theme.customizer.sectionSend" },
  { id: "toolbar", labelKey: "chat.theme.customizer.sectionToolbar" },
  { id: "topTools", labelKey: "chat.theme.customizer.sectionTopTools" },
  { id: "status", labelKey: "chat.theme.customizer.sectionStatus" },
  { id: "panel", labelKey: "chat.theme.customizer.sectionPanel" },
  { id: "typewriter", labelKey: "chat.theme.customizer.sectionTypewriter" },
  { id: "metadata", labelKey: "chat.theme.customizer.sectionMetadata" },
];

const EDIT_TIERS: readonly EditTier[] = ["base", "roomy", "standard", "compact", "tiny", "phone"];
const PLACEMENT_SECTIONS: readonly ChatThemeElementBlock[] = [
  "dialog",
  "name",
  "options",
  "input",
  "toolbar",
  "topTools",
  "status",
];

interface ChatThemeEditorProps {
  activeSection: StudioSectionId;
  draft: ChatThemeManifest;
  duplicateId: boolean;
  existingAssets: ChatThemeAssetEntry[];
  idError: string;
  isNewTheme: boolean;
  modifiedSections: ReadonlySet<StudioSectionId>;
  nameError: string;
  onActiveSectionChange: (section: StudioSectionId) => void;
  onClearBlockFields: (block: EditableThemeBlock, fields: string[]) => void;
  onClearGlobalFields: (fields: string[]) => void;
  onClearTypewriterFields: (fields: string[]) => void;
  /** Told which tier is being edited, so the preview can show it. */
  onEditTierChange?: (tier: EditTier) => void;
  onOptionStateChange: (state: OptionPreviewState) => void;
  onPatchBlock: (block: EditableThemeBlock, patch: Record<string, unknown>) => void;
  onPatchFonts: (fonts: ChatThemeFontFace[]) => void;
  onPatchGlobal: (patch: NonNullable<ChatThemeTokens["global"]>) => void;
  onPatchManifest: (patch: Partial<ChatThemeManifest>) => void;
  onPatchTypewriter: (patch: NonNullable<ChatThemeTokens["typewriter"]>) => void;
  onReplayTyping: () => void;
  onResetSection: (section: StudioSectionId) => void;
  onStageUploadAsset: (file: File, targetPath?: string) => Promise<string | null> | string | null;
  optionState: OptionPreviewState;
  pendingAssets: ReadonlyMap<string, PendingThemeAsset>;
  resolveAssetUrl: (relPath: string) => string;
}

export function ChatThemeEditor({
  activeSection,
  draft,
  duplicateId,
  existingAssets,
  idError,
  isNewTheme,
  modifiedSections,
  nameError,
  onActiveSectionChange,
  onClearBlockFields,
  onClearGlobalFields,
  onClearTypewriterFields,
  onEditTierChange,
  onOptionStateChange,
  onPatchBlock,
  onPatchFonts,
  onPatchGlobal,
  onPatchManifest,
  onPatchTypewriter,
  onReplayTyping,
  onResetSection,
  onStageUploadAsset,
  optionState,
  pendingAssets,
  resolveAssetUrl,
}: ChatThemeEditorProps) {
  const { language, t } = useI18n();
  const activeMeta = SECTION_ITEMS.find((item) => item.id === activeSection) ?? SECTION_ITEMS[0];
  const sectionModified = modifiedSections.has(activeSection);

  // Editing a tier writes that tier's overrides; the sections show the values in effect there.
  const [editTier, setEditTier] = useState<EditTier>("base");
  const patchBlock: typeof onPatchBlock =
    editTier === "base"
      ? onPatchBlock
      : (block, patch) => onPatchManifest({ tokens: patchTierBlock(draft.tokens, editTier, block, patch) });
  const clearBlockFields: typeof onClearBlockFields =
    editTier === "base"
      ? onClearBlockFields
      : (block, fields) => onPatchManifest({ tokens: clearTierBlockFields(draft.tokens, editTier, block, fields) });
  const placementBlock = PLACEMENT_SECTIONS.find((id) => id === activeSection);

  const sharedContext: EditorSectionContextProps = {
    assets: existingAssets,
    draft: draftAtTier(draft, editTier),
    onClearBlockFields: clearBlockFields,
    onClearGlobalFields,
    onClearTypewriterFields,
    onPatchBlock: patchBlock,
    onPatchFonts,
    onPatchGlobal,
    onPatchManifest,
    onPatchTypewriter,
    onStageUploadAsset,
    pendingAssets,
    resolveAssetUrl,
  };

  return (
    <div className="chat-theme-customizer__editor">
      <section aria-label={t("chat.theme.customizer.identitySummary")} className="chat-theme-customizer__identity-card">
        <div className="chat-theme-customizer__field-grid">
          <label className="chat-theme-customizer__field">
            <span>{t("common.name")}</span>
            <TextInput
              aria-invalid={Boolean(nameError)}
              onChange={(event) => onPatchManifest({ name: { ...draft.name, [language]: event.target.value } })}
              value={draft.name[language] ?? draft.name.zh_CN ?? draft.name.en ?? ""}
            />
            {nameError ? <small className="field-error">{nameError}</small> : null}
          </label>
          <label className="chat-theme-customizer__field">
            <span>{t("chat.theme.customizer.themeId")}</span>
            <TextInput
              aria-invalid={Boolean(idError || duplicateId)}
              disabled={!isNewTheme}
              onChange={(event) => onPatchManifest({ id: event.target.value.trim().toLowerCase() })}
              value={draft.id}
            />
            {idError || duplicateId ? (
              <small className="field-error">{duplicateId ? t("chat.theme.customizer.idDuplicate") : idError}</small>
            ) : null}
          </label>
        </div>
      </section>

      <div
        aria-label={t("chat.theme.customizer.tierEdit")}
        className="chat-theme-customizer__section-tabs chat-theme-customizer__tier-tabs"
        role="group"
      >
        <span className="chat-theme-customizer__tier-label">{t("chat.theme.customizer.tierEdit")}</span>
        {EDIT_TIERS.map((tier) => {
          const count = tier === "base" ? 0 : tierOverrideCount(draft.tokens, tier);
          return (
            <button
              aria-pressed={tier === editTier}
              className={`chat-theme-customizer__section-tab${tier === editTier ? " is-active" : ""}`}
              data-edit-tier={tier}
              key={tier}
              onClick={() => {
                setEditTier(tier);
                onEditTierChange?.(tier);
              }}
              type="button"
            >
              <span>{t(`chat.theme.customizer.tier.${tier}`)}</span>
              {count > 0 ? <span className="chat-theme-customizer__tier-count">{count}</span> : null}
            </button>
          );
        })}
      </div>
      {editTier !== "base" ? (
        <p className="chat-theme-customizer__tier-hint">{t("chat.theme.customizer.tierHint")}</p>
      ) : null}

      <div aria-label={t("chat.theme.customizer.title")} className="chat-theme-customizer__section-tabs" role="tablist">
        {SECTION_ITEMS.map((item) => {
          const active = item.id === activeSection;
          const modified = modifiedSections.has(item.id);
          return (
            <button
              aria-selected={active}
              className={`chat-theme-customizer__section-tab${active ? " is-active" : ""}`}
              key={item.id}
              onClick={() => onActiveSectionChange(item.id)}
              role="tab"
              type="button"
            >
              <span>{t(item.labelKey)}</span>
              {modified ? (
                <span
                  aria-label={t("chat.theme.customizer.modifiedBadge")}
                  className="chat-theme-customizer__tab-dot"
                />
              ) : null}
            </button>
          );
        })}
      </div>

      <section className="chat-theme-customizer__section-panel" role="tabpanel">
        <div className="chat-theme-customizer__section-panel-head">
          <h2>{t(activeMeta.labelKey)}</h2>
          <Button
            className="chat-theme-customizer__compact-btn"
            disabled={!sectionModified}
            icon={<RotateCcw aria-hidden className="button__icon" />}
            onClick={() => onResetSection(activeSection)}
            variant="ghost"
          >
            {t("chat.theme.customizer.sectionReset")}
          </Button>
        </div>

        <div className="chat-theme-customizer__section-panel-body">
          {activeSection === "metadata" ? <MetadataSection {...sharedContext} /> : null}
          {activeSection === "global" ? <GlobalSection {...sharedContext} /> : null}
          {activeSection === "dialog" ? <DialogSection {...sharedContext} /> : null}
          {activeSection === "name" ? <NameSection {...sharedContext} /> : null}
          {activeSection === "options" ? (
            <OptionsSection {...sharedContext} onOptionStateChange={onOptionStateChange} optionState={optionState} />
          ) : null}
          {activeSection === "input" ? <InputSection {...sharedContext} /> : null}
          {activeSection === "send" ? <SendSection {...sharedContext} /> : null}
          {activeSection === "toolbar" ? <ToolbarSection {...sharedContext} /> : null}
          {activeSection === "topTools" ? <TopToolsSection {...sharedContext} /> : null}
          {activeSection === "status" ? <StatusSection {...sharedContext} /> : null}
          {activeSection === "panel" ? <PanelSection {...sharedContext} /> : null}
          {activeSection === "typewriter" ? (
            <TypewriterSection {...sharedContext} onReplayTyping={onReplayTyping} />
          ) : null}
          {placementBlock ? <PlacementFields {...sharedContext} block={placementBlock} /> : null}
        </div>
      </section>
    </div>
  );
}
