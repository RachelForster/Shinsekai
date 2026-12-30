import type { HttpTransport } from "../httpTransport";
import type { VoiceDesignPlatform } from "./voiceDesignTypes";

export function createVoiceDesignHttpPlatform({ requestJson }: HttpTransport): VoiceDesignPlatform {
  const design = <T>(action: string, input: object, signal?: AbortSignal) =>
    requestJson<T>(`/api/characters/voice-design/${action}`, { method: "POST", body: JSON.stringify(input), signal });
  return {
    options: () => design("options", {}),
    polish: (input, signal) => design("polish", input, signal),
    checkSlot: (input, signal) => design("check-slot", input, signal),
    generate: (input, signal) => design("generate", input, signal),
    bind: (input) => design("bind", input),
    save: (input) => design("save", input),
    discard: (input) => design("discard", input),
    trial: (input, signal) => design("trial", input, signal),
  };
}
