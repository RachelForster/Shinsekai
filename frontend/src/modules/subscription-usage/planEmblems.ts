import type { PlanEmblemName } from "./planTiers";

/* Emblems are cut like stones: facets of one colour at different strengths. */
type Facet = readonly [strength: number, points: string];

const cut = (...facets: Facet[]) =>
  facets
    .map(([strength, points]) => `<polygon points="${points}" fill-opacity="${(0.4 + 0.6 * strength).toFixed(2)}"/>`)
    .join("");
const polar = (angle: number, radius: number) =>
  `${(12 + radius * Math.sin(angle)).toFixed(2)},${(12 - radius * Math.cos(angle)).toFixed(2)}`;
const wheel = (count: number, tip: number, notch: number, strengths: number[]) =>
  cut(
    ...Array.from({ length: 2 * count }, (_, step): Facet => {
      const from = polar((step * Math.PI) / count, step % 2 ? notch : tip);
      const to = polar(((step + 1) * Math.PI) / count, step % 2 ? tip : notch);
      return [strengths[step % strengths.length], `12,12 ${from} ${to}`];
    }),
  );
const person = (x: number, y: number, size: number, strength: number) =>
  `<g transform="translate(${x} ${y}) scale(${size})" fill-opacity="${strength}">` +
  '<circle cy="-4.6" r="4"/><path d="M-7 8.5C-7 3.8-4 1 0 1s7 2.8 7 7.5z"/></g>';
const rod = (path: string, width = 2) =>
  `<path d="${path}" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round"/>`;

const gem = cut(
  [0.75, "7,4 2,10 8,10"],
  [0.9, "7,4 12,4 8,10"],
  [1, "12,4 16,10 8,10"],
  [0.75, "12,4 17,4 16,10"],
  [0.5, "17,4 22,10 16,10"],
  [0.65, "2,10 8,10 12,21"],
  [0.95, "8,10 16,10 12,21"],
  [0.42, "16,10 22,10 12,21"],
);
const bag =
  rod("M8.5 7V5.2c0-.7.5-1.2 1.2-1.2h4.6c.7 0 1.2.5 1.2 1.2V7") +
  '<path d="M2 9c0-1.1.9-2 2-2h16c1.1 0 2 .9 2 2v4H2z"/>' +
  '<path d="M2 14.2h8v1.6h4v-1.6h8V18c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2z" fill-opacity=".65"/>';

/** Markup inside a 24×24 `<svg fill="currentColor">`. */
export const PLAN_EMBLEMS: Readonly<Record<PlanEmblemName, string>> = {
  bag,
  bagPlus:
    `<g transform="translate(0 3.5) scale(.84)">${bag}</g>` +
    '<path d="M19.5 0c.4 3.1 1.4 4.1 4.5 4.5-3.1.4-4.1 1.4-4.5 4.5-.4-3.1-1.4-4.1-4.5-4.5 3.1-.4 4.1-1.4 4.5-4.5z"/>',
  bolt: cut([1, "14.5,1 4,14 11,14 13,9.5"], [0.62, "13,9.5 20,9.5 9.5,23 11,14"]),
  brilliant:
    wheel(4, 11.2, 10.6, [0.95, 0.55, 0.8, 0.4]) +
    '<polygon points="12,6 16.2,7.8 18,12 16.2,16.2 12,18 7.8,16.2 6,12 7.8,7.8"/>',
  cap:
    cut([1, "12,3.5 23,9 12,14.5 1,9"]) +
    '<path d="M5.5 12.8v4.4c0 1.6 3 3.3 6.5 3.3s6.5-1.7 6.5-3.3v-4.4L12 16.2z" fill-opacity=".6"/>',
  coins:
    '<ellipse cx="12" cy="6" rx="8.5" ry="3.6"/>' +
    '<path d="M3.5 8.8c1.5 1.9 4.8 2.8 8.5 2.8s7-.9 8.5-2.8V12c0 2-3.8 3.6-8.5 3.6S3.5 14 3.5 12z" fill-opacity=".7"/>' +
    '<path d="M3.5 14.8c1.5 1.9 4.8 2.8 8.5 2.8s7-.9 8.5-2.8V18c0 2-3.8 3.6-8.5 3.6S3.5 20 3.5 18z" fill-opacity=".45"/>',
  crowd: person(5, 14.5, 0.7, 0.6) + person(19, 14.5, 0.7, 0.6) + person(12, 12.5, 1.05, 1),
  crown:
    cut(
      [0.7, "2.5,7 8,11.5 6.8,16.5 4.8,16.5"],
      [1, "8,11.5 12,4 12,16.5 6.8,16.5"],
      [0.78, "12,4 16,11.5 17.2,16.5 12,16.5"],
      [0.5, "16,11.5 21.5,7 19.2,16.5 17.2,16.5"],
    ) +
    '<rect x="4.6" y="18" width="14.8" height="3" rx="1"/>' +
    '<circle cx="2.6" cy="6" r="1.8"/><circle cx="12" cy="3" r="2"/><circle cx="21.4" cy="6" r="1.8"/>',
  duo: person(16.5, 12.5, 0.82, 0.55) + person(8.5, 12.5, 1, 1),
  flag:
    '<rect x="4" y="2" width="2.4" height="20" rx="1.2" fill-opacity=".55"/>' +
    cut([1, "7.5,3.5 21,8.5 7.5,8.5"], [0.65, "7.5,8.5 21,8.5 7.5,13.5"]),
  flask:
    '<path d="M8 2h8v2.2h-1.2v5L20 19c.8 1.5-.2 3-1.8 3H5.8C4.2 22 3.2 20.5 4 19l5.2-9.8v-5H8z" fill-opacity=".45"/>' +
    '<path d="M7.3 14.5h9.4L19 19c.4.9-.1 1.7-1 1.7H6c-.9 0-1.4-.8-1-1.7z"/>',
  gem,
  gemPlus: `<g transform="translate(-1 5.5) scale(.82)">${gem}</g>${rod("M19.5 1v7M16 4.5h7", 2.4)}`,
  key:
    '<path fill-rule="evenodd" d="M7.5 6a6 6 0 1 1 0 12 6 6 0 0 1 0-12zm0 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/>' +
    '<path d="M13.5 10.5H23v6h-3v-3h-2.2v2.2h-2.6v-2.2h-1.7z" fill-opacity=".65"/>',
  lock:
    '<path d="M7 10V7.5a5 5 0 0 1 10 0V10" fill="none" stroke="currentColor" stroke-width="2.6" stroke-opacity=".6"/>' +
    '<rect x="4" y="10" width="16" height="11.5" rx="2.5"/>',
  peaks: cut(
    [1, "12,2 12,7.5 3,15 3,9.5"],
    [0.7, "12,2 21,9.5 21,15 12,7.5"],
    [0.7, "12,10 12,15.5 3,23 3,17.5"],
    [0.42, "12,10 21,17.5 21,23 12,15.5"],
  ),
  plane: cut([1, "22,2 2,10.5 9.5,13.5"], [0.6, "22,2 9.5,13.5 13.5,22"], [0.35, "9.5,13.5 9.5,20.5 11.4,17.4"]),
  plus: wheel(3, 11.3, 11.3, [0.5, 0.32, 0.42]) + rod("M12 7v10M7 12h10", 2.8),
  rays: `<g transform="translate(2.4 6.2) scale(.8)">${gem}</g>${rod("M12 1v4.2M5 2.8l1.9 3.4M19 2.8l-1.9 3.4")}`,
  spark:
    '<path d="M10 2.5c.8 6.3 3.2 8.7 9.5 9.5-6.3.8-8.7 3.2-9.5 9.5-.8-6.3-3.2-8.7-9.5-9.5 6.3-.8 8.7-3.2 9.5-9.5z"/>' +
    '<path d="M19.3 1c.3 2.5 1.2 3.4 3.7 3.7-2.5.3-3.4 1.2-3.7 3.7-.3-2.5-1.2-3.4-3.7-3.7 2.5-.3 3.4-1.2 3.7-3.7z" fill-opacity=".75"/>',
  sprout:
    '<path d="M12.2 11.5C12.2 6.2 16 3 22 3c0 6-3.6 9.4-9.8 8.5z"/>' +
    '<path d="M11.6 14.5C11.6 10 8.2 7.4 2.5 7.4c0 5.3 3.4 8 9.1 7.1z" fill-opacity=".6"/>' +
    rod("M12 21.5V12"),
  star: wheel(5, 11.5, 5, [1, 0.6]),
  tower:
    '<path fill-rule="evenodd" d="M4 22V3.5L13 1v21zM7 7h3v2H7zm0 4h3v2H7zm0 4h3v2H7z"/>' +
    '<path d="M14.5 8.5L21 11v11h-6.5z" fill-opacity=".55"/>',
};
