import type { HttpTransport } from "../httpTransport";
import type { Character } from "./characterTypes";
import type {
  CharacterVoiceReferencesPlatform,
  VoiceReferenceAnnotateResult,
  VoiceReferenceSmartPickResult,
} from "./characterVoiceTypes";
import type { TaskSnapshot } from "./taskTypes";

export function createCharacterVoiceReferencesHttpPlatform(transport: HttpTransport): CharacterVoiceReferencesPlatform {
  const { encodePath, requestJson, waitForTask } = transport;

  const design = <T>(action: string, input: object, signal?: AbortSignal) =>
    requestJson<T>(`/api/characters/voice-design/${action}`, { method: "POST", body: JSON.stringify(input), signal });
  return {
    voiceDesign: {
      options: () => design("options", {}),
      polish: (input, signal) => design("polish", input, signal),
      checkSlot: (input, signal) => design("check-slot", input, signal),
      generate: (input, signal) => design("generate", input, signal),
      bind: (input) => design("bind", input),
      save: (input) => design("save", input),
      discard: (input) => design("discard", input),
      trial: (input, signal) => design("trial", input, signal),
    },
    uploadVoiceReferences: (input) =>
      requestJson<Character>("/api/characters/voice-references/upload", {
        body: JSON.stringify(input),
        method: "POST",
      }),
    updateVoiceReferences: (input) =>
      requestJson<Character>("/api/characters/voice-references/update", {
        body: JSON.stringify(input),
        method: "POST",
      }),
    deleteVoiceReferences: (input) =>
      requestJson<Character>("/api/characters/voice-references/delete", {
        body: JSON.stringify(input),
        method: "POST",
      }),
    annotateVoiceReferences: async (input, options) => {
      const task = await requestJson<TaskSnapshot<VoiceReferenceAnnotateResult>>(
        "/api/characters/voice-references/annotate",
        {
          body: JSON.stringify(input),
          method: "POST",
        },
      );
      return waitForTask(task, options);
    },
    smartPickVoiceReferences: async (input, options) => {
      const task = await requestJson<TaskSnapshot<VoiceReferenceSmartPickResult>>(
        "/api/characters/voice-references/smart-pick",
        {
          body: JSON.stringify(input),
          method: "POST",
        },
      );
      return waitForTask(task, options);
    },
    cancelVoiceReferenceTask: (taskId) => requestJson(`/api/tasks/${encodePath(taskId)}/cancel`, { method: "POST" }),
  };
}
