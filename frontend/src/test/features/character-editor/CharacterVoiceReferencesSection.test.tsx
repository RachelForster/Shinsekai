import type { ComponentProps } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Character, VoiceReference } from "../../../entities/config/types";
import { CharacterVoiceReferencesSection } from "../../../features/character-editor/CharacterVoiceReferencesSection";
import type { CharacterPageContext } from "../../../features/character-editor/characterContext";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { ToastProvider } from "../../../shared/ui";

const mockUploadVoiceReferences = vi.fn();
const mockUpdateVoiceReferences = vi.fn();
const mockDeleteVoiceReferences = vi.fn();
const mockAnnotateVoiceReferences = vi.fn();
const mockSmartPickVoiceReferences = vi.fn();
const mockCancelVoiceReferenceTask = vi.fn();
const mockSaveCharacter = vi.fn();

const pickerMockState = vi.hoisted(() => ({
  filePaths: ["D:/audio/happy.wav", "D:/audio/sad.ogg"],
  folderPath: "D:/voice_bank",
}));

vi.mock("../../../entities/files/repository", () => ({
  fileUrl: (path: string) => `asset://${path}`,
}));

vi.mock("../../../entities/character/repository", () => ({
  annotateCharacterVoiceReferences: (...args: unknown[]) => mockAnnotateVoiceReferences(...args),
  cancelCharacterVoiceReferenceTask: (...args: unknown[]) => mockCancelVoiceReferenceTask(...args),
  charactersQueryKey: ["characters"],
  deleteCharacterVoiceReferences: (...args: unknown[]) => mockDeleteVoiceReferences(...args),
  saveCharacter: (...args: unknown[]) => mockSaveCharacter(...args),
  smartPickCharacterVoiceReferences: (...args: unknown[]) => mockSmartPickVoiceReferences(...args),
  updateCharacterVoiceReferences: (...args: unknown[]) => mockUpdateVoiceReferences(...args),
  uploadCharacterVoiceReferences: (...args: unknown[]) => mockUploadVoiceReferences(...args),
}));

vi.mock("../../../shared/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../shared/ui")>();
  return {
    ...actual,
    AudioPlayer: ({ src }: { src: string }) => <audio data-testid="audio-player" src={src} />,
    FilePicker: ({
      onChange,
      onPathChange,
      pickLabel,
      value,
    }: {
      onChange?: (e: { target: { value: string } }) => void;
      onPathChange?: (path: string) => void;
      pickLabel?: string;
      value?: string;
    }) => (
      <div>
        <input aria-label="Audio folder" onChange={(event) => onChange?.(event)} value={value ?? ""} />
        <button onClick={() => onPathChange?.(pickerMockState.folderPath)} type="button">
          {pickLabel || "Browse"}
        </button>
      </div>
    ),
    PathPickerDialog: ({
      multiple,
      onClose,
      onSelect,
      onSelectMany,
      open,
      title,
    }: ComponentProps<typeof actual.PathPickerDialog>) => {
      if (!open) return null;
      return (
        <div aria-label={title} role="dialog">
          <button
            onClick={() => {
              if (multiple) onSelectMany?.(pickerMockState.filePaths);
              else onSelect?.(pickerMockState.filePaths[0]);
              onClose();
            }}
            type="button"
          >
            Confirm mocked audio files
          </button>
        </div>
      );
    },
  };
});

function buildCharacter(voiceReferences: VoiceReference[] = []): Character {
  return {
    avatar_type: "static",
    avatars: {},
    character_setting: "Quiet astronomer.",
    color: "#66ccff",
    emotion_tags: "",
    name: "Mika",
    pronunciation_map: {},
    speech_speed: 1,
    speech_volume: 1,
    sprite_prefix: "mika",
    sprite_scale: 1,
    sprites: [],
    voice_references: voiceReferences,
  };
}

function makeCtx(character: Character, overrides: Partial<CharacterPageContext> = {}): CharacterPageContext {
  return {
    aiActionPending: false,
    applyUploadedCharacter: vi.fn(),
    autoSaveError: "",
    autoSavePhase: "idle",
    autoSaveRetry: vi.fn(),
    beginSectionBusy: vi.fn(() => ({ release: vi.fn(), settled: Promise.resolve() })),
    buildCharacterCreateInput: vi.fn(() => ({ character, originalName: undefined })),
    cancelCreatingCharacter: vi.fn(),
    cancelDeleteCharacter: vi.fn(),
    cancelIdentityField: vi.fn(),
    cancelPendingRenameText: vi.fn(),
    closeSpriteGeneration: vi.fn(),
    confirmDeleteCharacter: vi.fn(),
    confirmIdentityField: vi.fn(),
    confirmRenameKeepText: vi.fn(),
    confirmRenameReplaceText: vi.fn(),
    currentCharacterName: character.name,
    data: [character],
    draft: character,
    exportCurrentCharacter: vi.fn(),
    exportPending: false,
    handleSpriteGenerationImported: vi.fn(),
    identityPending: false,
    identitySavingField: null,
    importCharacters: vi.fn(),
    importPending: false,
    inCreateMode: false,
    invalidateCharacters: vi.fn(),
    isCreating: false,
    isLoading: false,
    isSavedCharacter: true,
    isSelectionActive: vi.fn(() => true),
    liveNameError: "",
    liveSpritePrefixError: "",
    nameDirty: false,
    openSpriteGeneration: vi.fn(),
    patchDraft: vi.fn(),
    pendingDelete: null,
    pendingRenameText: null,
    pronunciationText: "",
    reloadCharacters: vi.fn(),
    replaceCharacterInCache: vi.fn(),
    requestCharacterDelete: vi.fn(),
    selfPersonaReset: { cancel: vi.fn(), confirm: vi.fn(), open: false, pending: false, request: vi.fn() },
    saveDraft: vi.fn(),
    savePending: false,
    selected: character,
    selectedCharacterKey: character.name,
    selectedName: character.name,
    selectExistingCharacter: vi.fn(),
    setNameError: vi.fn(),
    setPronunciationText: vi.fn(),
    setSectionBusy: vi.fn(),
    spriteGenerationOpen: false,
    spritePrefixDirty: false,
    startCreatingCharacter: vi.fn(),
    syncGeneratedSetting: vi.fn(),
    syncModelStateCharacter: vi.fn(),
    tryBeginAiAction: vi.fn(() => null),
    updateCharacterInCache: vi.fn(),
    updateField: vi.fn(),
    visionAvailable: true,
    voiceReferenceReadOnly: false,
    whenSavesEnd: async () => {},
    ...overrides,
  };
}

function renderSection(ctx: CharacterPageContext) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <I18nProvider language="en">
          <CharacterVoiceReferencesSection ctx={ctx} id="character-voice-references" />
        </I18nProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("CharacterVoiceReferencesSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders empty state, syntax hint, upload flow, and smart pick dialog", async () => {
    const emptyChar = buildCharacter([]);
    const uploadedChar = buildCharacter([
      {
        id: "vr-1",
        path: "data/speech/mika/voice_refs/happy.wav",
        emotion: "",
        trigger_tag: "",
        text: "",
        lang: "",
        duration_seconds: 5.4,
      },
    ]);
    mockUploadVoiceReferences.mockResolvedValue(uploadedChar);
    mockSmartPickVoiceReferences.mockImplementation(async (_input, opts) => {
      opts?.onTaskUpdate?.({
        createdAt: 1,
        id: "task-pick",
        kind: "character-voice-smart-pick",
        logs: ["Scanning"],
        message: "Picked 1 clip",
        phase: "completed",
        progress: 1,
        status: "succeeded",
        title: "Smart pick",
        updatedAt: 2,
      });
      return {
        character: uploadedChar,
        eligibleCount: 4,
        emotionBuckets: ["happy"],
        pickedCount: 1,
        scannedCount: 8,
      };
    });

    const ctx = makeCtx(emptyChar);
    renderSection(ctx);

    expect(screen.getByRole("tooltip")).toHaveTextContent(/Use \{trigger_tag\}/);
    expect(screen.getByText("No voice references")).toBeInTheDocument();

    // Upload flow
    fireEvent.click(screen.getAllByRole("button", { name: "Upload audio" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Confirm mocked audio files" }));

    await waitFor(() =>
      expect(mockUploadVoiceReferences).toHaveBeenCalledWith({
        name: "Mika",
        paths: ["D:/audio/happy.wav", "D:/audio/sad.ogg"],
      }),
    );
    expect(ctx.replaceCharacterInCache).toHaveBeenCalledWith(uploadedChar);

    // Smart pick dialog
    fireEvent.click(screen.getAllByRole("button", { name: "Smart pick" })[0]);
    const dialog = screen.getByRole("dialog", { name: "Smart pick voice clips from folder" });
    expect(dialog).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Choose a local folder containing voice lines" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Max clips to pick" }), { target: { value: "6" } });
    fireEvent.click(screen.getByRole("button", { name: "Start smart pick" }));

    await waitFor(() =>
      expect(mockSmartPickVoiceReferences).toHaveBeenCalledWith(
        { folderPath: "D:/voice_bank", maxCount: 6, name: "Mika" },
        expect.objectContaining({ onTaskUpdate: expect.any(Function) }),
      ),
    );
  });

  it("supports inline editing, trigger tag validation, multi-select batch delete, and smart annotate", async () => {
    const refs: VoiceReference[] = [
      {
        id: "v1",
        path: "data/speech/mika/voice_refs/clip_1.wav",
        emotion: "happy",
        trigger_tag: "happy",
        text: "Yay!",
        lang: "en",
        duration_seconds: 5.0,
        detected_emotion: "happy",
      },
      {
        id: "v2",
        path: "data/speech/mika/voice_refs/clip_2.wav",
        emotion: "",
        trigger_tag: "",
        text: "",
        lang: "",
        duration_seconds: 12.2,
      },
    ];
    const baseChar = buildCharacter(refs);
    const updatedChar = buildCharacter([
      refs[0],
      { ...refs[1], emotion: "gentle", trigger_tag: "gentle", text: "Good night.", lang: "en" },
    ]);
    mockUpdateVoiceReferences.mockResolvedValue(updatedChar);
    mockDeleteVoiceReferences.mockResolvedValue(buildCharacter([refs[1]]));
    mockAnnotateVoiceReferences.mockImplementation(async (_input, opts) => {
      opts?.onTaskUpdate?.({
        createdAt: 1,
        id: "task-ann",
        kind: "character-voice-annotate",
        logs: [],
        message: "Done",
        phase: "completed",
        progress: 1,
        status: "succeeded",
        title: "Annotate",
        updatedAt: 2,
      });
      return {
        annotatedCount: 1,
        character: updatedChar,
        failedCount: 0,
        failures: [],
        skippedCount: 1,
      };
    });

    renderSection(makeCtx(baseChar));

    expect(screen.getByText("ONNX: happy")).toBeInTheDocument();
    expect(screen.getByText("12.2s (3–10s advised)")).toBeInTheDocument();

    // Edit second row + validate duplicate / invalid trigger tag
    const tagInputs = screen.getAllByPlaceholderText("happy");
    fireEvent.change(tagInputs[1], { target: { value: "1bad!" } });
    expect(screen.getByText(/Use lowercase letters, digits, underscores, or hyphens/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save labels (1)" })).toBeDisabled();

    fireEvent.change(tagInputs[1], { target: { value: "happy" } });
    expect(screen.getAllByText('Duplicate trigger tag "happy".')).toHaveLength(2);

    fireEvent.change(tagInputs[1], { target: { value: "gentle" } });
    const emotionInputs = screen.getAllByPlaceholderText("happy, gentle");
    fireEvent.change(emotionInputs[1], { target: { value: "gentle" } });
    const textInputs = screen.getAllByPlaceholderText("Reference transcript");
    fireEvent.change(textInputs[1], { target: { value: "Good night." } });
    const langSelects = screen.getAllByLabelText("Language");
    fireEvent.change(langSelects[1], { target: { value: "en" } });

    fireEvent.click(screen.getByRole("button", { name: "Save labels (1)" }));
    await waitFor(() =>
      expect(mockUpdateVoiceReferences).toHaveBeenCalledWith({
        items: [{ emotion: "gentle", id: "v2", lang: "en", text: "Good night.", trigger_tag: "gentle" }],
        name: "Mika",
      }),
    );

    // Multi-select + Smart Annotate selected
    const firstCheckbox = screen.getByRole("checkbox", { name: "Select voice reference: clip_1.wav" });
    fireEvent.click(firstCheckbox);
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Smart annotate (1)" }));

    await waitFor(() =>
      expect(mockAnnotateVoiceReferences).toHaveBeenCalledWith(
        { ids: ["v1"], name: "Mika", overwrite: true },
        expect.objectContaining({ onTaskUpdate: expect.any(Function) }),
      ),
    );

    // Select all & Clear selection
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(screen.queryByText("2 selected")).not.toBeInTheDocument();

    // Select first & batch delete
    fireEvent.click(firstCheckbox);
    fireEvent.click(screen.getByRole("button", { name: "Delete selected (1)" }));
    expect(screen.getByRole("dialog", { name: "Delete voice references" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(mockDeleteVoiceReferences).toHaveBeenCalledWith({ ids: ["v1"], name: "Mika" }));
  });

  it("blocks reserved trigger tags and ignores late async mutations after switching characters", async () => {
    const refs: VoiceReference[] = [
      {
        id: "v1",
        path: "data/speech/mika/voice_refs/clip_1.wav",
        emotion: "happy",
        trigger_tag: "happy",
        text: "Yay!",
        lang: "en",
        duration_seconds: 5.0,
      },
    ];
    const mika = buildCharacter(refs);
    const rei = { ...buildCharacter([]), name: "Rei", sprite_prefix: "rei" };
    let resolveAnnotate!: (value: unknown) => void;
    let emitTask!: (task: unknown) => void;

    mockAnnotateVoiceReferences.mockImplementation((_input, opts) => {
      emitTask = (task) => opts?.onTaskUpdate?.(task);
      return new Promise((resolve) => {
        resolveAnnotate = resolve;
      });
    });

    const isSelectionActive = vi.fn((sourceKey: string, wasCreating: boolean) => sourceKey === "Mika" && !wasCreating);
    const sharedReplaceCharacterInCache = vi.fn();
    const sharedInvalidateCharacters = vi.fn();
    const sharedPatchDraft = vi.fn();
    const ctxMika = makeCtx(mika, {
      invalidateCharacters: sharedInvalidateCharacters,
      isSelectionActive,
      patchDraft: sharedPatchDraft,
      replaceCharacterInCache: sharedReplaceCharacterInCache,
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = (ctx: CharacterPageContext) => (
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <I18nProvider language="en">
            <CharacterVoiceReferencesSection ctx={ctx} />
          </I18nProvider>
        </ToastProvider>
      </QueryClientProvider>
    );

    const view = render(wrap(ctxMika));

    // Reserved directive validation blocks saving
    const tagInput = screen.getByPlaceholderText("happy");
    fireEvent.change(tagInput, { target: { value: "default" } });
    expect(screen.getByText('"default" is reserved to reset to the default voice.')).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save labels (1)" })).toBeDisabled();
    fireEvent.change(tagInput, { target: { value: "happy" } });

    // Start long-running annotation for Mika, then switch active selection to Rei before completion
    fireEvent.click(screen.getByRole("button", { name: "Smart annotate" }));
    await waitFor(() => expect(mockAnnotateVoiceReferences).toHaveBeenCalledTimes(1));

    isSelectionActive.mockReturnValue(false);
    const ctxRei = makeCtx(rei, {
      invalidateCharacters: sharedInvalidateCharacters,
      isSelectionActive,
      patchDraft: sharedPatchDraft,
      replaceCharacterInCache: sharedReplaceCharacterInCache,
    });
    view.rerender(wrap(ctxRei));

    emitTask({
      createdAt: 1,
      id: "task-stale",
      kind: "character-voice-annotate",
      logs: [],
      message: "Late progress",
      phase: "annotating",
      progress: 0.5,
      status: "running",
      title: "Annotate",
      updatedAt: 2,
    });
    expect(screen.queryByText("Late progress")).not.toBeInTheDocument();

    const updatedMika = buildCharacter([
      { ...refs[0], emotion: "joyful", trigger_tag: "joy", text: "Updated!", lang: "en" },
    ]);
    resolveAnnotate({
      annotatedCount: 1,
      character: updatedMika,
      failedCount: 0,
      failures: [],
      skippedCount: 0,
    });

    await waitFor(() => expect(sharedReplaceCharacterInCache).toHaveBeenCalledWith(updatedMika));
    expect(sharedPatchDraft).not.toHaveBeenCalled();
  });
});
