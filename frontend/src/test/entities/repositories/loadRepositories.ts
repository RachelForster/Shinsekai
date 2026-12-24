import { vi } from "vitest";
import type { ShinsekaiPlatform } from "../../../shared/platform/types";

export async function loadRepositories(platform: Partial<ShinsekaiPlatform>) {
  vi.resetModules();
  window.__SHINSEKAI_IPC__ = platform as ShinsekaiPlatform;
  return {
    background: await import("../../../entities/background/repository"),
    character: await import("../../../entities/character/repository"),
    chat: await import("../../../entities/chat/repository"),
    config: await import("../../../entities/config/repository"),
    effect: await import("../../../entities/effect/repository"),
    files: await import("../../../entities/files/repository"),
    logs: await import("../../../entities/logs/repository"),
    modelAssets: await import("../../../entities/model-assets/repository"),
    musicCover: await import("../../../entities/music-cover/repository"),
    plugin: await import("../../../entities/plugin/repository"),
    template: await import("../../../entities/template/repository"),
    tools: await import("../../../entities/tools/repository"),
  };
}
