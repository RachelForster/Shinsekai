import type { PageSectionDescriptor } from "./PageSectionHost";

export interface PageSectionModule<TCtx = unknown, TSlot extends string = "body"> {
  pageSection?: PageSectionDescriptor<TCtx, TSlot>;
  pageSections?: readonly PageSectionDescriptor<TCtx, TSlot>[];
}

export function definePageSection<TCtx, TSlot extends string = "body">(
  descriptor: PageSectionDescriptor<TCtx, TSlot>,
): PageSectionDescriptor<TCtx, TSlot> {
  return descriptor;
}

export function definePageSections<TCtx, TSlot extends string = "body">(
  descriptors: readonly PageSectionDescriptor<TCtx, TSlot>[],
): readonly PageSectionDescriptor<TCtx, TSlot>[] {
  return descriptors;
}

function isPageSectionDescriptor<TCtx, TSlot extends string>(
  value: unknown,
): value is PageSectionDescriptor<TCtx, TSlot> {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as Partial<PageSectionDescriptor<TCtx, TSlot>>;
  return (
    typeof candidate.id === "string" &&
    candidate.id.trim().length > 0 &&
    typeof candidate.order === "number" &&
    Number.isFinite(candidate.order) &&
    (typeof candidate.Component === "function" ||
      typeof candidate.Component === "object" ||
      typeof candidate.render === "function")
  );
}

/**
 * Collect self-declared `pageSection` / `pageSections` exports from eager
 * `import.meta.glob` module records, rejecting duplicate IDs and sorting
 * deterministically by `(order, id)`.
 */
export function collectPageSections<TCtx, TSlot extends string = "body">(
  modules: Record<string, Record<string, unknown>>,
): PageSectionDescriptor<TCtx, TSlot>[] {
  const byId = new Map<string, { descriptor: PageSectionDescriptor<TCtx, TSlot>; source: string }>();

  const register = (raw: unknown, source: string, exportName: string) => {
    if (!isPageSectionDescriptor<TCtx, TSlot>(raw)) {
      throw new Error(`Invalid ${exportName} export in ${source}: expected a PageSectionDescriptor`);
    }
    const existing = byId.get(raw.id);
    if (existing) {
      throw new Error(`Duplicate page section id "${raw.id}" declared in ${existing.source} and ${source}`);
    }
    byId.set(raw.id, { descriptor: raw, source });
  };

  for (const modulePath of Object.keys(modules).sort()) {
    const mod = modules[modulePath];
    if (!mod || typeof mod !== "object") {
      continue;
    }
    if ("pageSection" in mod && mod.pageSection !== undefined) {
      register(mod.pageSection, modulePath, "pageSection");
    }
    if ("pageSections" in mod && mod.pageSections !== undefined) {
      if (!Array.isArray(mod.pageSections)) {
        throw new Error(`Invalid pageSections export in ${modulePath}: expected an array`);
      }
      for (const item of mod.pageSections) {
        register(item, modulePath, "pageSections");
      }
    }
  }

  return [...byId.values()]
    .map((entry) => entry.descriptor)
    .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));
}
