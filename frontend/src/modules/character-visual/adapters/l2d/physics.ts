import type { SdkModel } from "./sdk";
import type { L2DControls } from "./state";

export type L2DParameterControl = L2DControls["parameters"][number];

/**
 * Cubism `updateOutputParameterValue` replaces the current parameter value only when
 * `output.weight / MaximumWeight >= 1.0` (`Weight >= 100`). Lower weights (`1`–`99`)
 * blend `pre * (1 - w) + physics * w` and must keep their intended partial physics blend.
 */
const FULL_OVERWRITE_WEIGHT = 100;

/**
 * Standard Cubism semantic parameters that must not be hijacked as upstream proxy
 * drivers for a different overwritten parameter (for example, `ParamBrowRY ->
 * ParamBrowRAngleSmoothing -> ParamBrowRAngle` must not rewrite brow height when
 * an expression authors brow angle).
 */
const STANDARD_SEMANTIC_PARAMETERS = new Set([
  "ParamAngleX",
  "ParamAngleY",
  "ParamAngleZ",
  "ParamBodyAngleX",
  "ParamBodyAngleY",
  "ParamBodyAngleZ",
  "ParamBreath",
  "ParamEyeBallX",
  "ParamEyeBallY",
  "ParamEyeLOpen",
  "ParamEyeROpen",
  "ParamEyeLSmile",
  "ParamEyeRSmile",
  "ParamBrowLY",
  "ParamBrowRY",
  "ParamBrowLX",
  "ParamBrowRX",
  "ParamBrowLAngle",
  "ParamBrowRAngle",
  "ParamBrowLForm",
  "ParamBrowRForm",
  "ParamMouthOpenY",
  "ParamMouthForm",
  "ParamCheek",
]);

interface RawPhysicsInput {
  Source?: { Target?: unknown; Id?: unknown };
  Weight?: unknown;
  Type?: unknown;
  Reflect?: unknown;
}

interface RawPhysicsOutput {
  Destination?: { Target?: unknown; Id?: unknown };
  VertexIndex?: unknown;
  Scale?: unknown;
  Weight?: unknown;
  Type?: unknown;
  Reflect?: unknown;
}

interface RawPhysicsSetting {
  Input?: unknown;
  Output?: unknown;
  Vertices?: unknown;
}

interface RawPhysicsDocument {
  PhysicsSettings?: unknown;
}

interface DirectLink {
  sourceId: string;
  sign: 1 | -1;
}

export interface PhysicsDriver {
  id: string;
  index: number;
  min: number;
  max: number;
  default: number;
  sign: 1 | -1;
}

export interface L2DPhysicsRouting {
  readonly overwrittenOutputs: ReadonlySet<string>;
  resolveDriver(parameterId: string): PhysicsDriver | undefined;
  /**
   * Resolve a steady-state upstream proxy driver suitable for ambient pose motion.
   * Prefers the strict 1-to-1 `resolveDriver`; otherwise falls back to the dominant
   * non-semantic `Angle` input when an overwritten parameter mixes secondary inertia
   * or minor breath coupling (e.g. `PositionZ(Angle) + PositionX(X) -> ParamBodyAngleZ`).
   */
  resolveAmbientDriver?(parameterId: string): PhysicsDriver | undefined;
}

export interface AuthoredPhysicsPlan {
  readonly routedToDriver: ReadonlyArray<{
    destIndex: number;
    destControl: L2DParameterControl;
    driver: PhysicsDriver;
  }>;
  readonly preserveAfterPhysics: readonly number[];
}

export const EMPTY_PHYSICS_ROUTING: L2DPhysicsRouting = {
  overwrittenOutputs: new Set<string>(),
  resolveDriver: () => undefined,
  resolveAmbientDriver: () => undefined,
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Map a parameter value linearly from `from` to `to`, keeping default aligned with
 * default and inverting direction when the physics link reflects the signal.
 */
export function mapParameterValue(
  value: number,
  from: L2DParameterControl,
  to: L2DParameterControl,
  sign: 1 | -1,
): number {
  const delta = value - from.default;
  if (!Number.isFinite(delta) || delta === 0) return to.default;
  const fromSpan = delta > 0 ? from.max - from.default : from.default - from.min;
  if (fromSpan <= 0) return to.default;
  const ratio = (delta / fromSpan) * sign;
  const toSpan = ratio > 0 ? to.max - to.default : to.default - to.min;
  return clamp(to.default + ratio * toSpan, to.min, to.max);
}

/**
 * Inspect a Cubism `physics3.json` document to discover:
 * 1. Parameters fully overwritten by `model.physics(dt)` (`Output.Weight >= 100`), and
 * 2. Dedicated single-input steady-state pass-through drivers (e.g. `AngleX -> ParamAngleX`
 *    used by VTube Studio physics-smoothed rigs).
 */
export function buildL2DPhysicsRouting(
  document: unknown,
  controls: L2DControls,
  indexes: ReadonlyMap<string, number>,
  protectedIds?: Iterable<string>,
): L2DPhysicsRouting {
  if (!isObject(document)) return EMPTY_PHYSICS_ROUTING;
  const settings = (document as RawPhysicsDocument).PhysicsSettings;
  if (!Array.isArray(settings) || settings.length === 0) return EMPTY_PHYSICS_ROUTING;

  const protectedSemantic = new Set<string>(STANDARD_SEMANTIC_PARAMETERS);
  if (protectedIds) {
    for (const id of protectedIds) protectedSemantic.add(id);
  }

  const overwrittenOutputs = new Set<string>();
  const directLinks = new Map<string, DirectLink>();
  const ambientLinks = new Map<string, DirectLink>();

  for (const rawSetting of settings) {
    if (!isObject(rawSetting)) continue;
    const setting = rawSetting as RawPhysicsSetting;
    const rawOutputs = Array.isArray(setting.Output) ? setting.Output : [];
    if (rawOutputs.length === 0) continue;

    const vertexCount = Array.isArray(setting.Vertices) ? setting.Vertices.length : undefined;
    const rawInputs = Array.isArray(setting.Input) ? setting.Input : [];
    const activeInputs: Array<{ id: string; type: string; reflect: boolean; weight: number }> = [];
    for (const rawInput of rawInputs) {
      if (!isObject(rawInput)) continue;
      const input = rawInput as RawPhysicsInput;
      const source = isObject(input.Source) ? input.Source : undefined;
      if (source?.Target !== "Parameter" || typeof source.Id !== "string" || !source.Id) continue;
      if (typeof input.Weight !== "number" || !Number.isFinite(input.Weight) || input.Weight <= 0) continue;
      activeInputs.push({
        id: source.Id,
        type: typeof input.Type === "string" ? input.Type : "",
        reflect: Boolean(input.Reflect),
        weight: input.Weight,
      });
    }

    const distinctSourceIds = new Set(activeInputs.map((item) => item.id));
    const singleAngleSource =
      distinctSourceIds.size === 1 &&
      activeInputs.every((item) => item.type === "Angle" && item.reflect === activeInputs[0].reflect)
        ? activeInputs[0]
        : undefined;

    const angleInputs = activeInputs.filter((item) => item.type === "Angle");
    const totalAngleWeight = angleInputs.reduce((sum, item) => sum + item.weight, 0);
    const angleGroups = new Map<string, { weight: number; reflect: boolean; consistent: boolean }>();
    for (const item of angleInputs) {
      const existing = angleGroups.get(item.id);
      if (!existing) {
        angleGroups.set(item.id, { weight: item.weight, reflect: item.reflect, consistent: true });
      } else {
        existing.weight += item.weight;
        if (existing.reflect !== item.reflect) existing.consistent = false;
      }
    }

    for (const rawOutput of rawOutputs) {
      if (!isObject(rawOutput)) continue;
      const output = rawOutput as RawPhysicsOutput;
      const destination = isObject(output.Destination) ? output.Destination : undefined;
      if (destination?.Target !== "Parameter" || typeof destination.Id !== "string") continue;
      const destId = destination.Id;
      if (!indexes.has(destId)) continue;
      if (
        typeof output.Weight !== "number" ||
        !Number.isFinite(output.Weight) ||
        output.Weight < FULL_OVERWRITE_WEIGHT
      ) {
        continue;
      }
      if (typeof output.VertexIndex !== "number" || !Number.isInteger(output.VertexIndex) || output.VertexIndex < 1) {
        continue;
      }
      if (vertexCount !== undefined && output.VertexIndex >= vertexCount) continue;

      overwrittenOutputs.add(destId);

      const outputType = typeof output.Type === "string" ? output.Type : "";
      const outputScale = typeof output.Scale === "number" && Number.isFinite(output.Scale) ? output.Scale : 0;
      const isSteadyOutput =
        outputScale !== 0 && ((outputType === "Angle" && output.VertexIndex === 1) || outputType === "X");
      // Only Angle->Angle (at vertex 1) and Angle->X hold steady-state output under Cubism physics.
      const isSteadyPassthrough =
        isSteadyOutput &&
        singleAngleSource !== undefined &&
        singleAngleSource.id !== destId &&
        indexes.has(singleAngleSource.id);

      if (isSteadyPassthrough) {
        const baseSign = outputType === "X" ? -1 : 1;
        const reflectSign = singleAngleSource.reflect !== Boolean(output.Reflect) ? -1 : 1;
        const scaleSign = outputScale < 0 ? -1 : 1;
        directLinks.set(destId, {
          sourceId: singleAngleSource.id,
          sign: (baseSign * reflectSign * scaleSign) as 1 | -1,
        });
        ambientLinks.delete(destId);
      } else {
        directLinks.delete(destId);
        let dominant: { id: string; weight: number; reflect: boolean } | undefined;
        if (isSteadyOutput && totalAngleWeight > 0) {
          for (const [sourceId, info] of angleGroups) {
            if (!info.consistent || sourceId === destId || !indexes.has(sourceId) || protectedSemantic.has(sourceId)) {
              continue;
            }
            if (info.weight / totalAngleWeight < 0.25) continue;
            if (!dominant || info.weight > dominant.weight) {
              dominant = { id: sourceId, weight: info.weight, reflect: info.reflect };
            }
          }
        }
        if (dominant) {
          const baseSign = outputType === "X" ? -1 : 1;
          const reflectSign = dominant.reflect !== Boolean(output.Reflect) ? -1 : 1;
          const scaleSign = outputScale < 0 ? -1 : 1;
          ambientLinks.set(destId, {
            sourceId: dominant.id,
            sign: (baseSign * reflectSign * scaleSign) as 1 | -1,
          });
        } else {
          ambientLinks.delete(destId);
        }
      }
    }
  }

  const resolveChain = (destId: string, firstLink: DirectLink): PhysicsDriver | undefined => {
    let currentId = firstLink.sourceId;
    let sign: 1 | -1 = firstLink.sign;
    const visited = new Set<string>([destId]);
    if (visited.has(currentId) || protectedSemantic.has(currentId)) return undefined;
    visited.add(currentId);

    while (directLinks.has(currentId)) {
      const link = directLinks.get(currentId)!;
      if (visited.has(link.sourceId) || protectedSemantic.has(link.sourceId)) {
        return undefined;
      }
      visited.add(link.sourceId);
      sign = (sign * link.sign) as 1 | -1;
      currentId = link.sourceId;
    }

    if (currentId === destId || overwrittenOutputs.has(currentId)) return undefined;
    const index = indexes.get(currentId);
    if (index === undefined) return undefined;
    const control = controls.parameters[index];
    return {
      id: currentId,
      index,
      min: control.min,
      max: control.max,
      default: control.default,
      sign,
    };
  };

  const resolvedDrivers = new Map<string, PhysicsDriver>();
  for (const [destId, link] of directLinks) {
    const driver = resolveChain(destId, link);
    if (driver) resolvedDrivers.set(destId, driver);
  }

  const ambientDrivers = new Map<string, PhysicsDriver>();
  for (const [destId, link] of ambientLinks) {
    if (resolvedDrivers.has(destId)) continue;
    const driver = resolveChain(destId, link);
    if (driver) ambientDrivers.set(destId, driver);
  }

  return {
    overwrittenOutputs,
    resolveDriver: (parameterId) => resolvedDrivers.get(parameterId),
    resolveAmbientDriver: (parameterId) => resolvedDrivers.get(parameterId) ?? ambientDrivers.get(parameterId),
  };
}

export function parseL2DPhysicsRouting(
  data: ArrayBuffer,
  controls: L2DControls,
  indexes: ReadonlyMap<string, number>,
  protectedIds?: Iterable<string>,
): L2DPhysicsRouting {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(data));
    return buildL2DPhysicsRouting(parsed, controls, indexes, protectedIds);
  } catch {
    return EMPTY_PHYSICS_ROUTING;
  }
}

/**
 * Decide how authored (and smoothly releasing) parameters interact with Cubism physics:
 * - Parameters with an unclaimed upstream proxy driver are forwarded before physics so
 *   secondary hair/ribbon physics follow smoothly.
 * - Overwritten parameters without a dedicated proxy driver (such as multi-input brow
 *   smoothing) are captured before physics and restored afterwards so saved expressions stay
 *   consistent with edit mode.
 */
export function planAuthoredPhysics(
  routing: L2DPhysicsRouting,
  controls: L2DControls,
  indexes: ReadonlyMap<string, number>,
  authoredIds: ReadonlySet<string>,
  releasingIds: ReadonlySet<string>,
  motionParameters: ReadonlySet<string>,
): AuthoredPhysicsPlan {
  if (routing.overwrittenOutputs.size === 0 || (authoredIds.size === 0 && releasingIds.size === 0)) {
    return { routedToDriver: [], preserveAfterPhysics: [] };
  }

  const candidateIds = new Set<string>([...authoredIds, ...releasingIds]);
  const driverClaims = new Map<string, string[]>();
  for (const id of candidateIds) {
    if (motionParameters.has(id)) continue;
    const driver = routing.resolveDriver(id);
    if (!driver) continue;
    if (motionParameters.has(driver.id) || authoredIds.has(driver.id) || releasingIds.has(driver.id)) continue;
    const claimants = driverClaims.get(driver.id);
    if (claimants) claimants.push(id);
    else driverClaims.set(driver.id, [id]);
  }

  const routedToDriver: Array<{
    destIndex: number;
    destControl: L2DParameterControl;
    driver: PhysicsDriver;
  }> = [];
  const preserveAfterPhysics: number[] = [];

  for (const id of candidateIds) {
    if (!routing.overwrittenOutputs.has(id) || motionParameters.has(id)) continue;
    const destIndex = indexes.get(id);
    if (destIndex === undefined) continue;

    const driver = routing.resolveDriver(id);
    const uniqueClaim =
      driver &&
      !motionParameters.has(driver.id) &&
      !authoredIds.has(driver.id) &&
      !releasingIds.has(driver.id) &&
      driverClaims.get(driver.id)?.length === 1;

    if (uniqueClaim) {
      routedToDriver.push({ destIndex, destControl: controls.parameters[destIndex], driver });
      continue;
    }

    // If a releasing parameter's driver is now explicitly authored in the new state, let the new driver win.
    if (!authoredIds.has(id) && driver && authoredIds.has(driver.id)) continue;
    preserveAfterPhysics.push(destIndex);
  }

  return { routedToDriver, preserveAfterPhysics };
}

export function applyRoutedAuthoredParameters(
  sdkModel: SdkModel,
  sampled: readonly number[],
  plan: AuthoredPhysicsPlan,
): void {
  for (const { destIndex, destControl, driver } of plan.routedToDriver) {
    const mapped = mapParameterValue(sampled[destIndex], destControl, driver, driver.sign);
    sdkModel.setParameterValueByIndex(driver.index, mapped);
  }
}
