import { getTtsProviderSpec } from "../../../config/providerSpecs";
import { translateRuntimeMessage } from "../../../i18n/runtimeLanguage";
import type { LlmModelOption } from "../../slices/configTypes";
import { resolveTtsAdapter } from "./adapters/registry";
import { strField } from "./adapters/tts/shared";
import type { StandaloneHttpClient } from "./httpClient";

/**
 * The voice provider's known models that give audio with the form's values, each asked for one
 * short piece of audio by this runtime's own adapter (so a model it cannot call is left out).
 */
export async function fetchStandaloneTtsModels(
  input: { config: Record<string, unknown>; provider: string },
  http: StandaloneHttpClient,
): Promise<LlmModelOption[]> {
  const spec = getTtsProviderSpec(input.provider);
  const adapter = spec?.modelProbe ? resolveTtsAdapter(spec.id) : null;
  const probe = adapter?.probeModel;
  if (!spec || !probe || !spec.knownModels.length) {
    throw new Error(translateRuntimeMessage("error.tts_models_unsupported", { provider: input.provider }));
  }
  if (!strField(input.config, "api_key")) {
    throw new Error(translateRuntimeMessage("error.tts_api_key_required", { provider: spec.id }));
  }
  const usable = await Promise.all(
    spec.knownModels.map((model) => probe(model, input.config, http).catch(() => false)),
  );
  return spec.knownModels.filter((_, index) => usable[index]).map((id) => ({ id, tags: [] }));
}
