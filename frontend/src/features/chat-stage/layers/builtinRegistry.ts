import { collectBuiltinStageLayers, type BuiltinStageLayerContext } from "./builtinContract";
import type { StageLayerDefinition } from "./types";

export {
  buildChatStagePluginContext,
  collectBuiltinStageLayers,
  defineBuiltinStageLayer,
  defineBuiltinStageLayers,
  isChatHiddenForVideoCall,
  type BuiltinStageLayerContext,
  type BuiltinStageLayerFactory,
} from "./builtinContract";

const builtinLayerModules = import.meta.glob<Record<string, unknown>>("./builtin/*.tsx", { eager: true });

export function buildBuiltinStageLayers(ctx: BuiltinStageLayerContext): StageLayerDefinition[] {
  return collectBuiltinStageLayers(builtinLayerModules, ctx);
}
