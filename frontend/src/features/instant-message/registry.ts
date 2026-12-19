import type { ImActionController, ImActionSlot } from "./types";

const controllerModules = import.meta.glob<{ default?: ImActionController }>("./controllers/**/*.ts", {
  eager: true,
});

function isValidController(candidate: unknown): candidate is ImActionController {
  if (!candidate || typeof candidate !== "object") {
    return false;
  }
  const item = candidate as Partial<ImActionController>;
  return (
    typeof item.id === "string" &&
    item.id.length > 0 &&
    typeof item.slot === "string" &&
    typeof item.order === "number" &&
    typeof item.labelKey === "string" &&
    typeof item.execute === "function" &&
    item.icon != null
  );
}

export function buildImControllerRegistry(
  modules: Record<string, { default?: ImActionController }>,
): readonly ImActionController[] {
  const seenIds = new Set<string>();
  const controllers: ImActionController[] = [];

  for (const [modulePath, mod] of Object.entries(modules)) {
    const controller = mod?.default;
    if (!controller) {
      continue;
    }
    if (!isValidController(controller)) {
      throw new Error(`Invalid instant-message controller exported from ${modulePath}`);
    }
    if (seenIds.has(controller.id)) {
      throw new Error(`Duplicate instant-message controller id: ${controller.id}`);
    }
    seenIds.add(controller.id);
    controllers.push(controller);
  }

  return controllers.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

const REGISTERED_CONTROLLERS = buildImControllerRegistry(controllerModules);

export function getRegisteredImControllers(): readonly ImActionController[] {
  return REGISTERED_CONTROLLERS;
}

export function getImControllersBySlot(slot: ImActionSlot): readonly ImActionController[] {
  return REGISTERED_CONTROLLERS.filter((controller) => controller.slot === slot);
}
