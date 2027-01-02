import type { SpriteFramePresentation, SpriteTransitionPresentation } from "../../shared/assets/spriteTransition";
import { isHorizontalTrimmed, type HorizontalBounds } from "./spriteHorizontalBounds";

export interface TransitionAdjustment {
  scale: number;
  x: number;
  y: number;
  brightness: number;
}

export interface TransitionHorizontalTrim {
  from?: HorizontalBounds;
  clip?: HorizontalBounds;
  to?: HorizontalBounds;
}

const neutral: TransitionAdjustment = { scale: 1, x: 0, y: 0, brightness: 1 };
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

function projected(frame: SpriteFramePresentation, aspect: number, trim?: HorizontalBounds) {
  const trimmed = isHorizontalTrimmed(trim) ? trim : undefined;
  const span = trimmed ? trimmed.right - trimmed.left : 1;
  const ratio = (frame.width / frame.height) * span;
  const height = Math.min(1, aspect / ratio);
  const width = (height * ratio) / aspect;
  const [left, top, right, bottom] = frame.bounds;
  const localLeft = trimmed ? (left - trimmed.left) / span : left;
  const localRight = trimmed ? (right - trimmed.left) / span : right;
  return {
    x: (1 - width) / 2 + (width * (localLeft + localRight)) / 2,
    y: 1 - height + (height * (top + bottom)) / 2,
    height: height * (bottom - top),
  };
}

function clipElementTransformGeometry(frame: SpriteFramePresentation, aspect: number, trim?: HorizontalBounds) {
  if (!isHorizontalTrimmed(trim)) {
    return { centerX: 0.5, width: 1 };
  }
  const span = trim!.right - trim!.left;
  const ratio = (frame.width / frame.height) * span;
  const trimWidth = Math.min(1, ratio / aspect);
  const fullWidth = trimWidth / span;
  return {
    centerX: 0.5 + fullWidth * (0.5 - (trim!.left + trim!.right) / 2),
    width: fullWidth,
  };
}

function endpoint(
  reference: SpriteFramePresentation,
  frame: SpriteFramePresentation,
  aspect: number,
  referenceTrim?: HorizontalBounds,
  frameTrim?: HorizontalBounds,
): TransitionAdjustment {
  const target = projected(reference, aspect, referenceTrim);
  const actual = projected(frame, aspect, frameTrim);
  if (!(actual.height > 0)) return neutral;
  const scale = clamp(target.height / actual.height, 0.88, 1.12);
  const clipGeometry = clipElementTransformGeometry(frame, aspect, frameTrim);
  const clampedHostShiftX = clamp(
    target.x - (clipGeometry.centerX + (actual.x - clipGeometry.centerX) * scale),
    -0.08,
    0.08,
  );
  return {
    scale,
    x: clipGeometry.width > 0 ? clampedHostShiftX / clipGeometry.width : 0,
    y: clamp(target.y - (0.5 + (actual.y - 0.5) * scale), -0.08, 0.08),
    brightness: frame.luma > 8 ? clamp(reference.luma / frame.luma, 0.85, 1.18) : 1,
  };
}

/** Correct the bridge only; preserve each sprite's authored framing and stage highlight. */
export function transitionAdjustment(
  presentation: SpriteTransitionPresentation | undefined,
  progress: number,
  aspect: number,
  trim?: TransitionHorizontalTrim,
): TransitionAdjustment {
  if (!presentation || !(aspect > 0)) return neutral;
  const from = endpoint(presentation.from, presentation.first, aspect, trim?.from, trim?.clip);
  const to = endpoint(presentation.to, presentation.last, aspect, trim?.to, trim?.clip);
  const time = clamp(Number.isFinite(progress) ? progress : 0, 0, 1);
  const mix = (a: number, b: number) => a + (b - a) * time;
  const result = {
    scale: mix(from.scale, to.scale),
    x: mix(from.x, to.x),
    y: mix(from.y, to.y),
    brightness: mix(from.brightness, to.brightness),
  };
  return Object.values(result).every(Number.isFinite) ? result : neutral;
}
