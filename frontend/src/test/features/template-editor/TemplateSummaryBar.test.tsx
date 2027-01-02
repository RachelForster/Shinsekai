import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TemplateCharactersSection } from "../../../features/template-editor/sections/TemplateCharactersSection";
import { TemplatePresetPromptsSection } from "../../../features/template-editor/sections/TemplatePresetPromptsSection";
import { TemplateSummaryBar } from "../../../features/template-editor/sections/TemplateSummaryBar";
import { TemplateSystemPromptSection } from "../../../features/template-editor/sections/TemplateSystemPromptSection";
import { resolveTemplateSetup } from "../../../features/template-editor/setupSpec";
import type { TemplateEditorContext } from "../../../features/template-editor/templateContext";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { ToastProvider } from "../../../shared/ui";

const mockNanami: TemplateEditorContext["characters"][number] = {
  avatar_type: "static",
  avatars: {},
  character_setting: "",
  color: "#66ccff",
  emotion_tags: "",
  name: "Nanami",
  pronunciation_map: {},
  speech_speed: 1,
  speech_volume: 1,
  sprite_prefix: "",
  sprite_scale: 1,
  sprites: [],
};

function buildMockCtx(overrides: Partial<TemplateEditorContext> = {}): TemplateEditorContext {
  return {
    allowPlayerDialogue: true,
    applySetupDraftPatch: vi.fn(),
    appliedPresetsSnapshot: [],
    autoOutfitSwitch: true,
    backgroundOptions: ["默认"],
    baseScenario: "Opening",
    behaviorConfig: {},
    behaviorId: "",
    catalogsPending: false,
    characterByName: new Map([["Nanami", mockNanami]]),
    characterDialogError: "",
    characterDialogOpen: false,
    characterPromptMode: "full",
    characters: [mockNanami],
    closeInitialization: vi.fn(),
    closeMobileAccess: vi.fn(),
    confirmCharacterConfig: vi.fn(async () => undefined),
    confirmPrimaryCharacters: vi.fn(async () => undefined),
    continueWithoutSmartSprite: vi.fn(),
    createOnly: false,
    dialogFormats: [{ id: "xml_v1", label: "XML" }],
    dismissSmartSpriteDialog: vi.fn(),
    draft: { content: "", id: "opening", name: "Opening", path: "", scenario: "Opening", system: "", updatedAt: "" },
    effectivePlayerCharacter: "",
    effects: [],
    enableSmartSpriteAndLaunch: vi.fn(async () => undefined),
    enableSmartSpriteFromBanner: vi.fn(),
    enabledRulesCount: 2,
    ensureBriefsPending: false,
    failedQuery: undefined,
    generatePending: false,
    handleConfirmSystemPrompt: vi.fn(),
    handleConfirmUserPrompt: vi.fn(),
    handleLaunch: vi.fn(),
    handleRegenerateFromDialog: vi.fn(async () => null),
    handleTemplateSelect: vi.fn(),
    handleVoiceLanguageChange: vi.fn(),
    hiddenPresetCount: 0,
    highSpriteCharacters: [],
    historyPath: "",
    initializationError: null,
    initializationOpen: false,
    initializationPending: false,
    initializationServiceProvided: false,
    initializationTask: null,
    initialOutfits: {},
    initSpritePath: "",
    isCreating: false,
    isLoading: false,
    launchPending: false,
    launchSetup: vi.fn(),
    maxDialogItems: 8,
    maxSpeechChars: 120,
    mediaSelectionMode: "indexed",
    memoryMode: "isolated",
    mobileAccessInfo: null,
    nameError: "",
    openCharacterDialog: vi.fn(),
    openLocalChatFromMobile: vi.fn(),
    outputFormat: "xml_v1",
    playerCharacter: "",
    presetsLibrary: { groups: [], presets: [] },
    presetsLibraryError: false,
    presetsLibraryPending: false,
    presetsLibraryReady: true,
    primaryCharacterDialogOpen: false,
    primaryCharacters: ["Nanami"],
    quickRestartOpen: false,
    readPlayerSpeech: false,
    resolvedSelectedPresets: [],
    restoreDefaultScenario: vi.fn(),
    retryPresetsLibrary: vi.fn(),
    roleSummaryText: "",
    runtimeClosing: false,
    runtimeLaunchDisabled: false,
    saveLibraryPresets: vi.fn(async (lib) => lib),
    savePending: false,
    savePresetsPending: false,
    saveTemplate: vi.fn(),
    scenarioStatusKey: "template.bar.scenarioCustom",
    selectBehaviorId: vi.fn(),
    selectedBackground: "默认",
    selectedBackgrounds: ["默认"],
    selectedCharacterRecords: [],
    selectedCharacters: ["Nanami"],
    selectedEffectNames: new Set(),
    sessionBehaviors: [],
    sessionDraftActive: false,
    optionsRestored: true,
    sessionRestored: true,
    setAutoOutfitSwitch: vi.fn(),
    setBehaviorConfig: vi.fn(),
    setCharacterDialogOpen: vi.fn(),
    setHistoryPath: vi.fn(),
    setInitialOutfits: vi.fn(),
    setInitSpritePath: vi.fn(),
    setMediaSelectionMode: vi.fn(),
    setMemoryMode: vi.fn(),
    setNameError: vi.fn(),
    setOutputFormat: vi.fn(),
    setQuickRestartOpen: vi.fn(),
    setSelectedBackground: vi.fn(),
    setSelectedBackgrounds: vi.fn(),
    toggleSelectedBackground: vi.fn(),
    setSessionDraftActive: vi.fn(),
    setShowInitialSprite: vi.fn(),
    setSystemPromptDialogOpen: vi.fn(),
    setUseCg: vi.fn(),
    setUserPromptDialogOpen: vi.fn(),
    setup: resolveTemplateSetup(undefined),
    showInitialSprite: false,
    showRoleSummary: false,
    showSmartSpriteBanner: false,
    smartSpriteDialogCharacters: [],
    smartSpriteDialogManualSystem: false,
    smartSpriteDialogOpen: false,
    smartSpritePending: false,
    systemConfigStale: false,
    systemManuallyEdited: false,
    systemPromptDialogOpen: false,
    systemStatusPill: { className: "is-auto", label: "Auto-generated" },
    templateSelectValue: "opening",
    templates: [],
    toggleEffect: vi.fn(),
    updateDraft: vi.fn(),
    useAllCharactersAsPrimary: vi.fn(),
    useCg: false,
    useChoice: false,
    useCot: false,
    useEffectPrompt: true,
    useNarration: true,
    userPromptDialogOpen: false,
    useStat: false,
    useTranslation: false,
    visiblePresetChips: [],
    voiceLanguage: "ja",
    ...overrides,
  };
}

function AllSummarySectionsHarness() {
  const [characterDialogOpen, setCharacterDialogOpen] = useState(false);
  const [userPromptDialogOpen, setUserPromptDialogOpen] = useState(false);
  const [systemPromptDialogOpen, setSystemPromptDialogOpen] = useState(false);
  const ctx = buildMockCtx({
    characterDialogOpen,
    openCharacterDialog: () => setCharacterDialogOpen(true),
    setCharacterDialogOpen,
    setSystemPromptDialogOpen,
    setUserPromptDialogOpen,
    systemPromptDialogOpen,
    userPromptDialogOpen,
  });

  return (
    <>
      <TemplateCharactersSection ctx={ctx} id="characters" />
      <TemplatePresetPromptsSection ctx={ctx} id="preset-prompts" />
      <TemplateSystemPromptSection ctx={ctx} id="system-prompt" />
    </>
  );
}

describe("TemplateSummaryBar", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("opens edit when clicking the bar body, title, or chip, without double-firing on edit button", () => {
    const onEdit = vi.fn();
    render(
      <I18nProvider language="en">
        <TemplateSummaryBar
          badges={<span className="template-summary-pill">1 selected</span>}
          editAriaLabel="Edit characters"
          onEdit={onEdit}
          sectionId="characters"
          title="Characters"
        >
          <span className="template-summary-chip">Nanami</span>
        </TemplateSummaryBar>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByText("Nanami"));
    fireEvent.click(screen.getByText("Characters"));
    fireEvent.click(screen.getByText("1 selected"));
    expect(onEdit).toHaveBeenCalledTimes(3);

    fireEvent.click(screen.getByRole("button", { name: "Edit characters" }));
    expect(onEdit).toHaveBeenCalledTimes(4);
  });

  it("does not trigger edit when the user has an active text selection", () => {
    const onEdit = vi.fn();
    vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => "Nanami" } as Selection);
    render(
      <I18nProvider language="en">
        <TemplateSummaryBar editAriaLabel="Edit characters" onEdit={onEdit} sectionId="characters" title="Characters">
          <span>Nanami</span>
        </TemplateSummaryBar>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByText("Nanami"));
    expect(onEdit).not.toHaveBeenCalled();
  });

  it("opens all three configuration dialogs when clicking anywhere inside each summary bar body", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <I18nProvider language="en">
            <AllSummarySectionsHarness />
          </I18nProvider>
        </ToastProvider>
      </QueryClientProvider>,
    );

    const charactersBar = document.querySelector(
      '[data-section="characters"] .template-summary-bar__body',
    ) as HTMLElement;
    fireEvent.click(charactersBar);
    expect(await screen.findByRole("dialog", { name: "Select & configure characters" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    const presetsBar = document.querySelector(
      '[data-section="preset-prompts"] .template-summary-bar__body',
    ) as HTMLElement;
    fireEvent.click(presetsBar);
    expect(await screen.findByRole("dialog", { name: "Edit preset prompts" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    const systemBar = document.querySelector(
      '[data-section="system-prompt"] .template-summary-bar__body',
    ) as HTMLElement;
    fireEvent.click(systemBar);
    expect(await screen.findByRole("dialog", { name: "Edit system prompt & generation rules" })).toBeVisible();
  });
});
