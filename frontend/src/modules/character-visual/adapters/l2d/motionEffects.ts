import type { SdkMotion, SdkParameterId, SdkParameterIds } from "./sdk";

function vector(ids: SdkParameterId[]): SdkParameterIds {
  return Object.freeze({ getSize: () => ids.length, at: (index: number) => ids[index] });
}

/** Resolve optional bindings once per model, preserving the order in model3.json. */
export function createMotionEffects(groups: unknown, handles: ReadonlyMap<string, SdkParameterId>) {
  const eyes = new Map<string, SdkParameterId>();
  const lips = new Map<string, SdkParameterId>();
  if (Array.isArray(groups)) {
    for (const group of groups) {
      if (group?.Target !== "Parameter" || !Array.isArray(group.Ids)) continue;
      const target = group.Name === "EyeBlink" ? eyes : group.Name === "LipSync" ? lips : undefined;
      if (!target) continue;
      for (const id of group.Ids) {
        if (typeof id !== "string" || !id) continue;
        const handle = handles.get(id);
        if (handle) target.set(id, handle);
      }
    }
  }
  const eyeIds = vector([...eyes.values()]);
  const lipIds = vector([...lips.values()]);
  return {
    eyes: [...eyes.keys()],
    lips: [...lips.keys()],
    // Cubism 5-r.4 reads both vectors on the first update, even for an unbound model.
    bind: (motion: SdkMotion) => motion.setEffectIds(eyeIds, lipIds),
  };
}
