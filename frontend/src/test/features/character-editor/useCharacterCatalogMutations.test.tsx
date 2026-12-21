import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useRef, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Character } from "../../../entities/config/types";
import { useCharacterCatalogMutations } from "../../../features/character-editor/controllers/useCharacterCatalogMutations";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { ToastProvider } from "../../../shared/ui";

const mockSaveCharacter = vi.fn();

vi.mock("../../../entities/character/repository", () => ({
  charactersQueryKey: ["characters"],
  deleteCharacter: vi.fn(),
  exportCharacter: vi.fn(),
  importCharacters: vi.fn(),
  saveCharacter: (character: Character, originalName?: string) => mockSaveCharacter(character, originalName),
}));

const initialCharacter: Character = {
  id: "char-1",
  name: "希耶尔",
  color: "#ffffff",
  sprite_prefix: "char_1",
  character_setting: "",
  emotion_tags: "立绘 1：微笑\n",
  gpt_model_path: "data/models/char_1/gpt.ckpt",
  sovits_model_path: "D:/external/sovits.pth",
  refer_audio_path: "data/speech/char_1/ref.wav",
  pronunciation_map: {},
  speech_speed: 1,
  speech_volume: 1,
  sprite_scale: 1,
  avatar_type: "static",
  avatars: {},
  sprites: [{ path: "data/sprite/char_1/01.png", voice_path: "data/speech/char_1/01.wav", voice_type: "fallback" }],
  voice_references: [
    {
      id: "vr-1",
      path: "data/speech/char_1/voice_refs/v1.wav",
      emotion: "happy",
      trigger_tag: "happy",
      text: "",
      lang: "zh",
    },
  ],
};

describe("useCharacterCatalogMutations identityMutation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("syncs backend-relocated asset paths into draft when sprite_prefix changes", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <I18nProvider language="en">{children}</I18nProvider>
        </ToastProvider>
      </QueryClientProvider>
    );

    const { result } = renderHook(
      () => {
        const [draft, setDraft] = useState<Character>(() => ({
          ...structuredClone(initialCharacter),
          sprite_prefix: "Ciel",
        }));
        const [selectedName, setSelectedName] = useState("希耶尔");
        const [, setIdentitySavingField] = useState<"name" | "sprite_prefix" | null>(null);
        const [, setIsCreating] = useState(false);
        const [, setNameError] = useState("");
        const [, setPendingDelete] = useState<string | null>(null);
        const [, setPronunciationText] = useState("");
        const [, setSpritePrefixError] = useState("");
        const [, setSpritePrefixTouched] = useState(false);
        const [, setSyncedCharacterKey] = useState("char-1");

        const activeCharacterKeyRef = useRef("char-1");
        const cancelAutoSaveRef = useRef(async () => {});
        const deletedCharacterKeysRef = useRef(new Set<string>());
        const discardAutoSaveRef = useRef(async () => {});
        const identityMutationEpochRef = useRef(0);
        const identityPendingRef = useRef(false);
        const isCreatingRef = useRef(false);
        const restoreAutoSaveRef = useRef((_targetResetKey?: string) => {});

        const mutations = useCharacterCatalogMutations({
          activeCharacterKeyRef,
          cancelAutoSaveRef,
          data: [structuredClone(initialCharacter)],
          deletedCharacterKeysRef,
          discardAutoSaveRef,
          identityMutationEpochRef,
          identityPendingRef,
          isCreatingRef,
          queryClient,
          restoreAutoSaveRef,
          setDraft,
          setIdentitySavingField,
          setIsCreating,
          setNameError,
          setPendingDelete,
          setPronunciationText,
          setSelectedName,
          setSpritePrefixError,
          setSpritePrefixTouched,
          setSyncedCharacterKey,
        });
        return { draft, selectedName, ...mutations };
      },
      { wrapper },
    );

    const relocatedFromServer: Character = {
      ...structuredClone(initialCharacter),
      sprite_prefix: "Ciel",
      gpt_model_path: "data/models/Ciel/gpt.ckpt",
      refer_audio_path: "data/speech/Ciel/ref.wav",
      sprites: [{ path: "data/sprite/Ciel/01.png", voice_path: "data/speech/Ciel/01.wav", voice_type: "fallback" }],
      voice_references: [
        {
          id: "vr-1",
          path: "data/speech/Ciel/voice_refs/v1.wav",
          emotion: "happy",
          trigger_tag: "happy",
          text: "",
          lang: "zh",
        },
      ],
    };
    mockSaveCharacter.mockResolvedValueOnce(relocatedFromServer);

    act(() => {
      result.current.identityMutation.mutate({
        character: { ...structuredClone(initialCharacter), sprite_prefix: "Ciel" },
        field: "sprite_prefix",
        originalName: "希耶尔",
        sourceKey: "char-1",
      });
    });

    await waitFor(() => expect(result.current.identityMutation.isSuccess).toBe(true));
    expect(result.current.draft.sprite_prefix).toBe("Ciel");
    expect(result.current.draft.sprites[0].path).toBe("data/sprite/Ciel/01.png");
    expect(result.current.draft.sprites[0].voice_path).toBe("data/speech/Ciel/01.wav");
    expect(result.current.draft.gpt_model_path).toBe("data/models/Ciel/gpt.ckpt");
    expect(result.current.draft.sovits_model_path).toBe("D:/external/sovits.pth");
    expect(result.current.draft.refer_audio_path).toBe("data/speech/Ciel/ref.wav");
    expect(result.current.draft.voice_references?.[0].path).toBe("data/speech/Ciel/voice_refs/v1.wav");
  });
});
