/** The scenes the theme preview can stand in front of, in the order the picker's 3×3 grid shows them. */
export const PREVIEW_BACKDROP_IDS = [
  "aurora-lake",
  "itsukushima-water-torii",
  "new-year-shrine",
  "rainy-tokyo-apartment",
  "sapporo-christmas",
  "skytree-kinshi-park",
  "summer-coast",
  "tokyo-station-marunouchi",
  "yanaka-sunset-stairs",
] as const;

export type PreviewBackdropId = (typeof PREVIEW_BACKDROP_IDS)[number];

export const PREVIEW_DEFAULT_BACKDROP: PreviewBackdropId = "aurora-lake";

const images = import.meta.glob<string>("./backdrops/*.webp", { eager: true, import: "default", query: "?url" });

function urlOf(file: string): string {
  return images[`./backdrops/${file}`] ?? "";
}

/** Full 2048×1536 picture, cropped to the stage by the preview. */
export function previewBackdropUrl(id: PreviewBackdropId): string {
  return urlOf(`${id}.webp`);
}

/** 320×240 picture for the picker. */
export function previewBackdropThumbUrl(id: PreviewBackdropId): string {
  return urlOf(`${id}.thumb.webp`);
}
