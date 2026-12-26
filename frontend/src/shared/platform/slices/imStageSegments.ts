import type {
  ImMessage,
  ImStageActionSegment,
  ImStageActionSegmentData,
  ImStageEffectAction,
  ImStageEffectMode,
} from "./imTypes";

type RawRecord = Record<string, unknown>;

const VALID_STAGE_EFFECT_MODES = new Set<ImStageEffectMode>([
  "once",
  "loop",
  "stop",
  "ambient",
  "ambient_stop",
  "ambient_stop_all",
  "expose",
  "shelter",
  "leave",
]);

function cleanOptString(value: unknown, maxLen = 1024): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
}

function cleanPosInt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined;
  return Math.round(value);
}

function cleanNonNegInt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  return Math.round(value);
}

export function normalizeStageEffectAction(raw: unknown): ImStageEffectAction | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const rec = raw as RawRecord;
  const rawMode = String(rec.mode ?? "")
    .trim()
    .toLowerCase() as ImStageEffectMode;
  if (!VALID_STAGE_EFFECT_MODES.has(rawMode)) return undefined;
  const keyword = cleanOptString(rec.keyword, 160);
  const audioUrl = cleanOptString(rec.audio_url);
  const imageUrl = cleanOptString(rec.image_url);
  const imageDurationMs = cleanPosInt(rec.image_duration_ms);
  const ambientKey = cleanOptString(rec.ambient_key, 160);
  const ambientUrl = cleanOptString(rec.ambient_url);
  const rawLayer = String(rec.ambient_layer ?? "")
    .trim()
    .toLowerCase();
  const ambientLayer = rawLayer === "front" ? "front" : rawLayer === "back" ? "back" : undefined;
  const ambientAudioUrl = cleanOptString(rec.ambient_audio_url);
  return {
    mode: rawMode,
    ...(keyword ? { keyword } : {}),
    ...(audioUrl ? { audio_url: audioUrl } : {}),
    ...(imageUrl ? { image_url: imageUrl } : {}),
    ...(imageDurationMs !== undefined ? { image_duration_ms: imageDurationMs } : {}),
    ...(ambientKey ? { ambient_key: ambientKey } : {}),
    ...(ambientUrl ? { ambient_url: ambientUrl } : {}),
    ...(ambientLayer ? { ambient_layer: ambientLayer } : {}),
    ...(ambientAudioUrl ? { ambient_audio_url: ambientAudioUrl } : {}),
  };
}

export function normalizeStageActionData(raw: unknown): ImStageActionSegmentData | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as RawRecord;
  const speaker = cleanOptString(rec.speaker, 120);
  const spriteIndex = cleanNonNegInt(rec.sprite_index);
  const motion = cleanOptString(rec.motion, 48)?.toLowerCase();
  const motionDurationMs = cleanPosInt(rec.motion_duration_ms);
  const backgroundPath = cleanOptString(rec.background_path);
  const backgroundTransition = cleanOptString(rec.background_transition, 48)?.toLowerCase();
  const effect = normalizeStageEffectAction(rec.effect);
  const rawLeaves = Array.isArray(rec.leave_speakers) ? rec.leave_speakers : [];
  const leaveSpeakers = Array.from(
    new Set(rawLeaves.map((entry) => cleanOptString(entry, 120)).filter((entry): entry is string => Boolean(entry))),
  );
  const hasAction =
    spriteIndex !== undefined ||
    Boolean(motion) ||
    Boolean(backgroundPath) ||
    Boolean(backgroundTransition) ||
    Boolean(effect) ||
    leaveSpeakers.length > 0;
  if (!hasAction) return null;
  return {
    ...(speaker ? { speaker } : {}),
    ...(spriteIndex !== undefined ? { sprite_index: spriteIndex } : {}),
    ...(motion ? { motion } : {}),
    ...(motionDurationMs !== undefined ? { motion_duration_ms: motionDurationMs } : {}),
    ...(backgroundPath ? { background_path: backgroundPath } : {}),
    ...(backgroundTransition ? { background_transition: backgroundTransition } : {}),
    ...(effect ? { effect } : {}),
    ...(leaveSpeakers.length > 0 ? { leave_speakers: leaveSpeakers } : {}),
  };
}

export function getMessageStageActionSegment(
  msg: Pick<ImMessage, "message"> | null | undefined,
): ImStageActionSegment | undefined {
  return msg?.message?.find((seg): seg is ImStageActionSegment => seg.type === "shinsekai.stage_action");
}
