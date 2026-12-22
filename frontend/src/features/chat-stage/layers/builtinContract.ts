import type { ReactNode } from "react";

import type { Character } from "../../../entities/config/types";
import type { TranslateFn } from "../../../shared/i18n";
import type { PluginActionRunContext } from "../../../shared/platform/types";
import type { ChatStagePageController } from "../controllers/useChatStagePageController";
import type { StageLayerDefinition } from "./types";

export interface BuiltinStageLayerContext {
  controller: ChatStagePageController;
  layerManager?: ReactNode;
  layerManagerOpen?: boolean;
  speakerPortraitCharacters?: readonly Character[];
  t: TranslateFn;
}

export type BuiltinStageLayerFactory = (
  ctx: BuiltinStageLayerContext,
) => StageLayerDefinition | readonly StageLayerDefinition[] | null | undefined;

export function defineBuiltinStageLayer(factory: BuiltinStageLayerFactory): BuiltinStageLayerFactory {
  return factory;
}

export function defineBuiltinStageLayers(factory: BuiltinStageLayerFactory): BuiltinStageLayerFactory {
  return factory;
}

export function buildChatStagePluginContext(controller: ChatStagePageController): PluginActionRunContext {
  const { state, viewModel } = controller;
  return {
    entityId: state.sessionId || undefined,
    entityType: "chat-session",
    extra: {
      behaviorId: viewModel.behavior?.behaviorId ?? "",
      sessionId: state.sessionId ?? "",
    },
    page: "chat-stage",
  };
}

export function isChatHiddenForVideoCall(controller: ChatStagePageController): boolean {
  const { videoCall, videoCallChatExpanded } = controller.screenShare;
  return (videoCall.active || videoCall.starting) && !videoCallChatExpanded;
}

function isStageLayerDefinition(candidate: unknown): candidate is StageLayerDefinition {
  if (!candidate || typeof candidate !== "object") {
    return false;
  }
  const layer = candidate as Partial<StageLayerDefinition>;
  return (
    typeof layer.id === "string" &&
    layer.id.trim().length > 0 &&
    typeof layer.slot === "string" &&
    typeof layer.render === "function"
  );
}

/**
 * Collect self-registered `stageLayer` / `stageLayers` factories from eager
 * `import.meta.glob` module records, rejecting duplicate layer IDs.
 */
export function collectBuiltinStageLayers(
  modules: Record<string, Record<string, unknown>>,
  ctx: BuiltinStageLayerContext,
): StageLayerDefinition[] {
  const layers: StageLayerDefinition[] = [];
  const seenIds = new Map<string, string>();

  const append = (raw: unknown, source: string) => {
    if (!raw) {
      return;
    }
    const items = Array.isArray(raw) ? raw : [raw];
    for (const item of items) {
      if (!isStageLayerDefinition(item)) {
        throw new Error(`Invalid builtin stage layer produced by ${source}`);
      }
      const existing = seenIds.get(item.id);
      if (existing) {
        throw new Error(`Duplicate builtin stage layer id "${item.id}" declared in ${existing} and ${source}`);
      }
      seenIds.set(item.id, source);
      layers.push(item);
    }
  };

  for (const modulePath of Object.keys(modules).sort()) {
    const mod = modules[modulePath];
    if (!mod || typeof mod !== "object") {
      continue;
    }
    for (const exportName of ["stageLayer", "stageLayers"] as const) {
      const factory = mod[exportName];
      if (factory === undefined) {
        continue;
      }
      if (typeof factory !== "function") {
        throw new Error(`Invalid ${exportName} export in ${modulePath}: expected a factory function`);
      }
      append((factory as BuiltinStageLayerFactory)(ctx), modulePath);
    }
  }

  return layers;
}
