import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { VoiceDesignDialog } from "../../../features/character-editor/VoiceDesignDialog";
import type { CharacterPageContext } from "../../../features/character-editor/characterContext";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import { ToastProvider } from "../../../shared/ui";
import { PlatformRequestError } from "../../../shared/platform/errors";

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setup(provider = "minimax-tts", ready = true, model = "") {
  const api = {
    options: vi
      .fn()
      .mockResolvedValue({ providers: [{ id: provider, ready, model, url: "https://mock.invalid" }], canTrial: true }),
    checkSlot: vi.fn().mockResolvedValue({ remaining: 4 }),
    polish: vi.fn().mockResolvedValue({ description: "A warm, steady voice with clear articulation." }),
    generate: vi.fn().mockResolvedValue({ samples: [{ id: "first", audio: "YWJj" }] }),
    bind: vi.fn().mockResolvedValue({ status: "bound", active: true }),
    save: vi.fn().mockResolvedValue({
      status: "saved",
      character: { name: "Mika", refer_audio_path: "voice.wav", prompt_text: "Good morning!", prompt_lang: "en" },
    }),
    trial: vi.fn().mockResolvedValue({ audio: "YQ==" }),
    discard: vi.fn().mockResolvedValue({}),
  };
  const ctx = {
    draft: {},
    currentCharacterName: "Mika",
    beginSectionBusy: vi.fn(() => ({ settled: Promise.resolve(), release: vi.fn() })),
    selectedCharacterKey: "Mika",
    isSelectionActive: vi.fn(() => true),
    patchDraft: vi.fn(),
    replaceCharacterInCache: vi.fn(),
    invalidateCharacters: vi.fn(),
  } as unknown as CharacterPageContext;
  const close = vi.fn();
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <I18nProvider language="en">
          <VoiceDesignDialog api={api} ctx={ctx} onClose={close} />
        </I18nProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { api, ctx, close, client, ...view };
}

async function fill() {
  await screen.findByText(/mock.invalid/);
  fireEvent.change(screen.getByLabelText(/Voice description/), {
    target: { value: "A deep and steady radio presenter" },
  });
  fireEvent.change(screen.getByLabelText(/Sample script/), { target: { value: "Good morning!" } });
  return screen.getByRole("button", { name: "Generate samples" });
}

it("previews a short draft without sending the script or making a voice request", async () => {
  const { api } = setup("elevenlabs-tts", false);
  const service = screen.getAllByRole("combobox")[0];
  await waitFor(() => expect(service).toBeEnabled());
  fireEvent.click(service);
  fireEvent.click(await screen.findByRole("option", { name: "ElevenLabs" }));
  const draft = screen.getByLabelText(/Voice description/);
  const script = screen.getByLabelText(/Sample script/);
  const polish = screen.getByRole("button", { name: "Polish with AI" });
  expect(polish).toBeDisabled();
  fireEvent.change(draft, { target: { value: "  Warm  " } });
  fireEvent.change(script, { target: { value: "private script" } });
  fireEvent.click(polish);
  expect(polish).toBeDisabled();
  const apply = await screen.findByRole("button", { name: "Use suggestion" });
  expect(api.polish).toHaveBeenCalledWith({ provider: "elevenlabs-tts", description: "Warm" }, expect.any(AbortSignal));
  expect(draft).toHaveValue("  Warm  ");
  fireEvent.click(apply);
  expect(draft).toHaveValue("A warm, steady voice with clear articulation.");
  expect(script).toHaveValue("private script");
  expect(api.generate).not.toHaveBeenCalled();
  expect(api.save).not.toHaveBeenCalled();
});

it("keeps the original and clears suggestions when the draft or service changes", async () => {
  const { api } = setup();
  const generate = await fill();
  const polish = screen.getByRole("button", { name: "Polish with AI" });
  const draft = screen.getByLabelText(/Voice description/);
  fireEvent.click(polish);
  const keep = await screen.findByText("Keep original");
  expect(generate).toBeDisabled();
  fireEvent.click(keep);
  expect(generate).toBeEnabled();
  expect(draft).toHaveValue("A deep and steady radio presenter");
  fireEvent.click(polish);
  await screen.findByText("Keep original");
  fireEvent.change(draft, { target: { value: "Quiet" } });
  expect(screen.queryByText("Use suggestion")).toBeNull();
  fireEvent.click(polish);
  await screen.findByText("Keep original");
  fireEvent.click(screen.getAllByRole("combobox")[0]);
  fireEvent.click(await screen.findByRole("option", { name: "ElevenLabs" }));
  expect(screen.queryByText("Use suggestion")).toBeNull();
  expect(draft).toHaveValue("Quiet");
  expect(api.generate).not.toHaveBeenCalled();
});

it("preserves the draft and shows a localized error if the chat model is missing", async () => {
  const { api } = setup();
  await fill();
  api.polish.mockRejectedValueOnce(new PlatformRequestError("secret", 400, "voice_design.llm_config"));
  fireEvent.click(screen.getByText("Polish with AI"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Set up a chat model");
  expect(screen.getByLabelText(/Voice description/)).toHaveValue("A deep and steady radio presenter");
  expect(api.polish).toHaveBeenCalledTimes(1);
});

it("prevents paid generation with missing credentials or a short ElevenLabs script", async () => {
  const first = setup("minimax-tts", false);
  expect(await fill()).toBeDisabled();
  first.unmount();
  setup("elevenlabs-tts");
  const generate = await fill();
  expect(generate).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Sample script/), { target: { value: "a".repeat(100) } });
  expect(generate).toBeEnabled();
});

it("shows a safe ElevenLabs reason without revealing the raw response or retrying", async () => {
  const { api } = setup("elevenlabs-tts");
  const button = await fill();
  fireEvent.change(screen.getByLabelText(/Sample script/), { target: { value: "a".repeat(100) } });
  api.generate.mockRejectedValueOnce(
    new PlatformRequestError("secret", 400, "voice_design.restricted", {
      diagnostic: "HTTP 401 · detected_unusual_activity",
    }),
  );
  fireEvent.click(button);
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("detected unusual activity");
  expect(alert).toHaveTextContent("HTTP 401 · detected_unusual_activity");
  expect(alert).not.toHaveTextContent("secret");
  expect(api.generate).toHaveBeenCalledTimes(1);
  expect(button).toBeEnabled();
});

it("confirms replacement and patches only the default voice fields of the active draft", async () => {
  const { api, ctx, close } = setup();
  ctx.draft.refer_audio_path = "previous.wav";
  api.save.mockResolvedValueOnce({ status: "confirm" }).mockResolvedValueOnce({ status: "confirm" });
  fireEvent.click(await fill());
  await screen.findByRole("radio");
  const save = screen.getByRole("button", { name: /Save selected/ });
  fireEvent.click(save);
  const modal = await screen.findByRole("dialog", { name: "Replace default reference audio?" });
  fireEvent.click(within(modal).getByRole("button", { name: "Cancel" }));
  expect(ctx.patchDraft).not.toHaveBeenCalled();
  expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ hasDraft: true, replace: false }));
  fireEvent.click(save);
  fireEvent.click(await screen.findByRole("button", { name: "Replace voice" }));
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(api.save).toHaveBeenLastCalledWith(expect.objectContaining({ id: "first", replace: true }));
  expect(ctx.beginSectionBusy).toHaveBeenCalledWith("character-voice");
  const update = vi.mocked(ctx.patchDraft).mock.calls[0][0] as (value: object) => object;
  const current = { voice_references: [{ id: "preserved" }], color: "unsaved" };
  expect(update(current)).toEqual({
    ...current,
    refer_audio_path: "voice.wav",
    prompt_text: "Good morning!",
    prompt_lang: "en",
  });
});

it("saves only the chosen preview, retries without regenerating and ignores a changed selection", async () => {
  const { api, ctx, close } = setup("elevenlabs-tts");
  api.generate.mockResolvedValue({
    samples: [
      { id: "a", audio: "YQ==" },
      { id: "b", audio: "Yg==" },
      { id: "c", audio: "Yw==" },
    ],
  });
  const generate = await fill();
  fireEvent.change(screen.getByLabelText(/Sample script/), { target: { value: "a".repeat(100) } });
  fireEvent.click(generate);
  const radios = await screen.findAllByRole("radio");
  expect(generate).toBeDisabled();
  fireEvent.click(radios[1]);
  fireEvent.change(screen.getByLabelText("Enter a different line"), { target: { value: "Another line" } });
  fireEvent.click(screen.getByRole("button", { name: "Test with local chat TTS" }));
  await waitFor(() =>
    expect(api.trial).toHaveBeenCalledWith(
      expect.objectContaining({ id: "b", text: "Another line" }),
      expect.anything(),
    ),
  );
  const save = screen.getByRole("button", { name: /Save selected/ });
  await waitFor(() => expect(save).toBeEnabled());
  api.save.mockRejectedValueOnce(new PlatformRequestError("secret", 400, "voice_design.expired"));
  fireEvent.click(save);
  expect(await screen.findByRole("alert")).toHaveTextContent("expired");
  expect(screen.queryByText("secret")).toBeNull();
  vi.mocked(ctx.isSelectionActive).mockReturnValue(false);
  fireEvent.click(save);
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ id: "b", name: "Mika" }));
  expect(api.generate).toHaveBeenCalledOnce();
  expect(ctx.patchDraft).not.toHaveBeenCalled();
});

it("binds only the selected sample without saving WAV or switching the active service", async () => {
  const { api, client, close } = setup();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  api.generate.mockResolvedValue({
    samples: [
      { id: "first", audio: "YQ==", canBind: false },
      { id: "second", audio: "Yg==", canBind: true },
    ],
  });
  api.bind.mockResolvedValueOnce({ status: "bound", active: false });
  fireEvent.click(await fill());
  const radios = await screen.findAllByRole("radio");
  expect(screen.queryByText(/Use selected voice/)).toBeNull();
  fireEvent.click(radios[1]);
  expect(screen.getByText(/first synthesis/i)).toBeVisible();
  const bind = screen.getByText("Use selected voice for Mika on MiniMax Speech");
  fireEvent.click(bind);
  fireEvent.click(bind);
  expect(await screen.findByText(/Select MiniMax Speech as the TTS provider/)).toBeInTheDocument();
  expect(api.bind).toHaveBeenCalledTimes(1);
  expect(api.bind).toHaveBeenCalledWith({ name: "Mika", session: expect.any(String), id: "second", replace: false });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["config"], exact: true });
  expect(api.save).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: /Save selected/ })).toBeEnabled();
});

it("requires confirmation before replacing a voice and lets the user retry after a failed write", async () => {
  const { api } = setup();
  api.generate.mockResolvedValue({ samples: [{ id: "one", audio: "YQ==", canBind: true }] });
  api.bind
    .mockRejectedValueOnce(new PlatformRequestError("sensitive", 400, "voice_design.bind_failed"))
    .mockResolvedValueOnce({ status: "confirm" });
  fireEvent.click(await fill());
  const bind = await screen.findByText(/Use selected voice/);
  fireEvent.click(bind);
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not save the mapping");
  fireEvent.click(bind);
  const replace = await screen.findByText("Replace voice");
  expect(api.bind).toHaveBeenCalledTimes(2);
  fireEvent.click(replace);
  expect(await screen.findByText(/Updated the voice for Mika/)).toBeInTheDocument();
  expect(api.bind).toHaveBeenLastCalledWith(expect.objectContaining({ id: "one", replace: true }));
  expect(api.generate).toHaveBeenCalledTimes(1);
});

it("asks before creating the selected ElevenLabs preview", async () => {
  const { api } = setup("elevenlabs-tts");
  api.generate.mockResolvedValue({
    samples: [{ id: "preview", audio: "YQ==", canBind: true, requiresCreation: true }],
  });
  api.bind.mockResolvedValueOnce({ status: "create" });
  const generate = await fill();
  fireEvent.change(screen.getByLabelText(/Sample script/), { target: { value: "x".repeat(105) } });
  fireEvent.click(generate);
  fireEvent.click(await screen.findByText(/Use selected voice for Mika/));
  const confirm = await screen.findByText("Create and continue");
  expect(api.bind).toHaveBeenCalledOnce();
  expect(api.bind.mock.calls[0][0].create).toBeUndefined();
  fireEvent.click(confirm);
  await waitFor(() => expect(api.bind).toHaveBeenCalledTimes(2));
  expect(api.bind.mock.calls[1][0]).toMatchObject({ id: "preview", create: true });
});

it("checks a free Seed slot and invalidates consent when its ID changes", async () => {
  const { api } = setup("doubao-tts", true, "doubao-seed-tts-3.0");
  const generate = await fill();
  const slot = screen.getByLabelText(/Unused Doubao/);
  fireEvent.change(slot, { target: { value: "S_1" } });
  fireEvent.click(screen.getByText("Check slot and remaining uses"));
  const consent = await screen.findByRole("checkbox");
  expect(generate).toBeDisabled();
  fireEvent.click(consent);
  expect(generate).toBeEnabled();
  fireEvent.change(slot, { target: { value: "S_2" } });
  expect(generate).toBeDisabled();
  expect(screen.queryByRole("checkbox")).toBeNull();
  fireEvent.click(screen.getByText("Check slot and remaining uses"));
  fireEvent.click(await screen.findByRole("checkbox"));
  fireEvent.click(generate);
  expect(api.generate.mock.calls[0][0]).toMatchObject({
    speakerId: "S_2",
    remaining: 4,
    confirmed: true,
    model: "doubao-seed-tts-3.0",
  });
  await screen.findByRole("radio");
  expect(generate).toBeDisabled();
});

it("blocks incompatible Bailian models before a paid request", async () => {
  const { api } = setup("qwen-tts", true, "qwen3-tts-flash");
  const generate = await fill();
  fireEvent.change(screen.getByLabelText(/Sample script/), { target: { value: "x".repeat(30) } });
  expect(screen.getByText(/qwen-audio-3.1-tts-flash/)).toBeVisible();
  expect(generate).toBeDisabled();
  expect(api.generate).not.toHaveBeenCalled();
});

it("does not double-submit, and discards the session on unmount", async () => {
  const { api, unmount } = setup();
  api.generate.mockImplementation(() => new Promise(() => {}));
  const button = await fill();
  fireEvent.click(button);
  fireEvent.click(button);
  expect(api.generate).toHaveBeenCalledOnce();
  const [request, signal] = api.generate.mock.calls[0];
  unmount();
  expect(signal.aborted).toBe(true);
  expect(api.discard).toHaveBeenCalledWith({ session: request.session, name: "Mika" });
});
