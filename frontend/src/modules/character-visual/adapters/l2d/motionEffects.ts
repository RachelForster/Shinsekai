import type { SdkModel, SdkMotion, SdkParameterIds } from "./sdk";

/** Initialize every motion, including models with no optional effect bindings.
 * Cubism leaves both lists null until setEffectIds is called. Supplying its
 * read-only vector contract also supports already installed SDK runtimes.
 */
export function bindMotionEffects(motion: SdkMotion, model: SdkModel, eyes: string[], lips: string[]) {
  const indexes = new Map(
    Array.from({ length: model.getParameterCount() }, (_, index) => [model.getParameterId(index).getString().s, index]),
  );
  const list = (names: string[]): SdkParameterIds => {
    const ids = [...new Set(names)].flatMap((name) => {
      const index = indexes.get(name);
      return index === undefined ? [] : [model.getParameterId(index)];
    });
    return { getSize: () => ids.length, at: (index) => ids[index] };
  };
  motion.setEffectIds(list(eyes), list(lips));
}
