import type { HttpTransport } from "../httpTransport";
import type { StorySuggestion } from "../storyEditorTypes";
import type { StoryPlatform } from "./chatTypes";
import type { StoryGenerationTask } from "./storyTypes";
import type { TaskSnapshot } from "./taskTypes";

export function createStoryHttpPlatform(transport: HttpTransport): StoryPlatform {
  const { encodePath, requestJson, waitForTask } = transport;
  const postJson = <T>(path: string, body: unknown) =>
    requestJson<T>(path, { body: JSON.stringify(body), method: "POST" });

  return {
    readDocument: (storyPath) => postJson("/api/story/editor/read", { storyPath }),
    saveDocument: (input) => postJson("/api/story/editor/save", input),
    suggestGraph: async (input) =>
      waitForTask(await postJson<TaskSnapshot<StorySuggestion>>("/api/story/editor/suggest", input)),
    list: () => requestJson("/api/story/library"),
    delete: async (storyPath) => {
      await postJson("/api/story/library/delete", { storyPath });
    },
    prepareLaunch: (storyPath, historyPath = "") => postJson("/api/story/launch-payload", { storyPath, historyPath }),
    getPreview: (id) => requestJson(`/api/story/generation/${encodePath(id)}/preview`),
    startSession: (storyPath) => postJson("/api/story/start", { storyPath }),
    cancelGeneration: (id) => postJson<StoryGenerationTask>(`/api/story/generation/${encodePath(id)}/cancel`, {}),
    getGeneration: (id) => requestJson<StoryGenerationTask>(`/api/story/generation/${encodePath(id)}`),
    regenerateGeneration: async (id, stage, options) =>
      waitForTask(
        await postJson<TaskSnapshot<StoryGenerationTask>>(`/api/story/generation/${encodePath(id)}/regenerate`, {
          stage,
        }),
        options,
      ),
    resumeGeneration: async (id, options) =>
      waitForTask(
        await postJson<TaskSnapshot<StoryGenerationTask>>(`/api/story/generation/${encodePath(id)}/resume`, {}),
        options,
      ),
    startGeneration: async (input, options) =>
      waitForTask(await postJson<TaskSnapshot<StoryGenerationTask>>("/api/story/generation/start", input), options),
  };
}
