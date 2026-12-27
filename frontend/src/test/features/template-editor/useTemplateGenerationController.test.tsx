import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useTemplateEditorController } from "../../../features/template-editor/controllers/useTemplateEditorController";
import { I18nProvider } from "../../../shared/i18n";
import { sampleConfig } from "../../../shared/platform/sampleData";
import type { TemplateGenerateInput, TemplateSummary } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

const mocks = vi.hoisted(() => ({
  generateTemplate: vi.fn(),
  launchChat: vi.fn(),
  saveTemplate: vi.fn(),
  templates: [] as TemplateSummary[],
}));

vi.mock("../../../entities/background/repository", () => ({
  backgroundsQueryKey: ["backgrounds"],
  listBackgrounds: async () => [{ name: "Room" }],
}));
vi.mock("../../../entities/character/repository", () => ({
  charactersQueryKey: ["characters"],
  ensureCharacterBriefs: async () => ({ characters: [], generatedNames: [] }),
  listCharacters: async () => [
    { color: "#66ccff", name: "Nanami", sprites: [] },
    { color: "#ff99aa", name: "Mika", sprites: [] },
  ],
}));
vi.mock("../../../entities/chat/repository", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getChatRuntimeStatus: async () => ({ state: "idle" }),
  launchChat: mocks.launchChat,
}));
vi.mock("../../../entities/config/repository", () => ({
  configQueryKey: ["config"],
  getAppConfig: async () => structuredClone(sampleConfig),
  getMemoryStatus: async () => ({ modelCached: true, status: "ready" }),
  saveSystemConfig: vi.fn(),
}));
vi.mock("../../../entities/effect/repository", () => ({ effectsQueryKey: ["effects"], listEffects: async () => [] }));
vi.mock("../../../entities/plugin/repository", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listPluginSessionBehaviors: async () => [],
}));
vi.mock("../../../entities/template/repository", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  generateTemplate: mocks.generateTemplate,
  getTemplateSession: async () => null,
  getUserPromptPresets: async () => ({
    groups: ["Tone"],
    presets: [{ content: "Speak softly.", group: "Tone", id: "soft", name: "Soft" }],
  }),
  listDialogFormats: async () => [{ builtin: true, id: "xml_v1", label: "XML" }],
  listTemplates: async () => [...mocks.templates],
  saveTemplate: mocks.saveTemplate,
  saveTemplateSession: async (session: unknown) => session,
  saveTemplateSetupDraft: async (session: unknown) => session,
}));

interface Request {
  answer: () => Promise<void>;
  input: TemplateGenerateInput;
}

/** The new-chat page, with every request for a system prompt waiting until the test answers it. */
async function openPage() {
  const requests: Request[] = [];
  mocks.generateTemplate.mockImplementation(
    (input: TemplateGenerateInput) =>
      new Promise((resolve) => {
        const answer = async () => {
          await act(async () => {
            resolve({
              content: "",
              id: "",
              name: input.name,
              path: "",
              resolvedCharacters: input.characters,
              scenario: input.scenario,
              system: `rules for ${input.characters.join(" and ")}`,
              updatedAt: "",
            });
          });
        };
        requests.push({ answer, input });
      }),
  );
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>
      <I18nProvider language="en">
        <ToastProvider>{children}</ToastProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
  const { result } = renderHook(() => useTemplateEditorController({ createOnly: true }), { wrapper });
  const page = () => result.current;
  await waitFor(() => expect(page().sessionRestored && page().characters.length > 0 && !page().isLoading).toBe(true));
  const cast = (...names: string[]) =>
    act(() =>
      page().confirmCharacterConfig({
        allowPlayerDialogue: true,
        characterPromptMode: "full",
        playerCharacter: "",
        primaryCharacters: names,
        readPlayerSpeech: false,
        selectedCharacters: names,
      }),
    );
  const asked = (count: number) => waitFor(() => expect(requests).toHaveLength(count));
  return { asked, cast, page, requests };
}

const savedTemplate = (name: string): TemplateSummary => ({
  baseScenario: `${name} scene`,
  content: "",
  id: `${name}.txt`,
  name,
  outputFormat: "xml_v1",
  path: name,
  scenario: `${name} scene`,
  system: `${name}'s own rules`,
  updatedAt: "",
});

describe("what is edited while the system prompt is being written", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    mocks.launchChat.mockResolvedValue({ dialogText: "launched" });
    mocks.templates.length = 0;
    mocks.saveTemplate.mockImplementation(async (template: TemplateSummary) => {
      const saved = { ...template, id: `${template.name}.txt` };
      mocks.templates.push(saved);
      return saved;
    });
  });

  it("keeps the opening scene, the presets and the name, and starts the chat with them", async () => {
    const { asked, cast, page, requests } = await openPage();
    await cast("Nanami");
    await asked(1);
    expect(requests[0].input.scenario).not.toBe("");

    act(() => page().updateDraft({ baseScenario: "At the sea, dusk." }));
    act(() => page().updateDraft({ name: "Seaside", selectedPresetIds: ["soft"] }));
    await requests[0].answer();

    await waitFor(() => expect(page().draft.system).toBe("rules for Nanami"));
    expect(page().baseScenario).toBe("At the sea, dusk.");
    expect(page().draft.name).toBe("Seaside");
    expect(page().resolvedSelectedPresets.map((preset) => preset.id)).toEqual(["soft"]);

    await act(async () => page().handleLaunch(false));
    await waitFor(() =>
      expect(mocks.launchChat).toHaveBeenCalledWith(
        expect.objectContaining({
          characters: ["Nanami"],
          scenario: "At the sea, dusk.\n\nSpeak softly.",
          system: "rules for Nanami",
        }),
        expect.anything(),
      ),
    );
  });

  it("keeps a character who joined, and asks for a prompt with both", async () => {
    const { asked, cast, page, requests } = await openPage();
    await cast("Nanami");
    await asked(1);
    await cast("Nanami", "Mika");
    await requests[0].answer();

    expect(page().selectedCharacters).toEqual(["Nanami", "Mika"]);
    await asked(2);
    expect(requests[1].input.characters).toEqual(["Nanami", "Mika"]);
    await requests[1].answer();
    await waitFor(() => expect(page().draft.system).toBe("rules for Nanami and Mika"));
    expect(page().selectedCharacters).toEqual(["Nanami", "Mika"]);
  });

  it("keeps a system prompt that was written by hand", async () => {
    const { asked, cast, page, requests } = await openPage();
    await cast("Nanami");
    await asked(1);
    act(() =>
      page().handleConfirmSystemPrompt({
        maxDialogItems: page().maxDialogItems,
        maxSpeechChars: page().maxSpeechChars,
        mediaSelectionMode: page().mediaSelectionMode,
        outputFormat: page().outputFormat,
        system: "My own rules",
        systemManuallyEdited: true,
        useChoice: page().useChoice,
        useCot: page().useCot,
        useEffectPrompt: page().useEffectPrompt,
        useNarration: page().useNarration,
        useStat: page().useStat,
        useTranslation: page().useTranslation,
      }),
    );
    await requests[0].answer();

    await waitFor(() => expect(page().generatePending).toBe(false));
    expect(page().draft.system).toBe("My own rules");
  });

  it.each(["Beta", "Alpha"])("keeps the own prompt of a template that was chosen (%s)", async (name) => {
    mocks.templates.push(savedTemplate("Alpha"), savedTemplate("Beta"));
    const { asked, cast, page, requests } = await openPage();
    await waitFor(() => expect(page().draft.name).toBe("Alpha"));
    await cast("Nanami");
    await asked(1);
    act(() => page().handleTemplateSelect(`${name}.txt`));
    await requests[0].answer();

    await waitFor(() => expect(page().generatePending).toBe(false));
    expect(page().templateSelectValue).toBe(`${name}.txt`);
    act(() => page().saveTemplate());
    await waitFor(() => expect(mocks.saveTemplate).toHaveBeenCalledOnce());
    expect(mocks.saveTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ name, scenario: `${name} scene`, system: `${name}'s own rules` }),
    );

    // Another cast still gets a prompt of its own.
    await cast("Nanami", "Mika");
    await asked(2);
    await requests[1].answer();
    await waitFor(() => expect(page().draft.system).toBe("rules for Nanami and Mika"));
  });

  it("comes to a template that was only saved", async () => {
    const { asked, cast, page, requests } = await openPage();
    await cast("Nanami");
    await asked(1);
    act(() => page().updateDraft({ name: "Seaside" }));
    act(() => page().saveTemplate());
    await waitFor(() => expect(page().templateSelectValue).toBe("Seaside.txt"));
    await requests[0].answer();
    await waitFor(() => expect(page().draft.system).toBe("rules for Nanami"));
    expect(page().draft.name).toBe("Seaside");
  });
});

describe("a start that waits for the system prompt", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    mocks.launchChat.mockResolvedValue({ dialogText: "launched" });
    mocks.templates.length = 0;
    mocks.templates.push(savedTemplate("Alpha"));
  });

  /** Sprites are chosen in another way than the prompt was written for, so the start asks for a new one first. */
  async function pressStart() {
    const opened = await openPage();
    const { asked, cast, page, requests } = opened;
    await cast("Nanami");
    await asked(1);
    await requests[0].answer();
    await waitFor(() => expect(page().draft.system).toBe("rules for Nanami"));
    act(() => page().updateDraft({ mediaSelectionMode: "semantic" }));
    await act(async () => page().handleLaunch(false));
    await asked(2);
    expect(mocks.launchChat).not.toHaveBeenCalled();
    return opened;
  }

  it("starts the chat once the prompt is there", async () => {
    const { requests } = await pressStart();
    await requests[1].answer();
    await waitFor(() => expect(mocks.launchChat).toHaveBeenCalledOnce());
  });

  it.each([
    ["everybody left the cast", ({ cast }) => cast()],
    ["a template was chosen", ({ page }) => act(() => page().handleTemplateSelect("Alpha.txt"))],
  ] satisfies Array<[string, (opened: Awaited<ReturnType<typeof openPage>>) => unknown]>)(
    "is over when %s, so the next prompt starts nothing",
    async (_change, change) => {
      const opened = await pressStart();
      const { asked, cast, page, requests } = opened;
      await change(opened);
      await requests[1].answer();
      await cast("Mika");
      await asked(3);
      await requests[2].answer();
      await waitFor(() => expect(page().draft.system).toBe("rules for Mika"));
      expect(mocks.launchChat).not.toHaveBeenCalled();
    },
  );
});
