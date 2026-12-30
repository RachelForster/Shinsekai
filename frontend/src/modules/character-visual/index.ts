/** Public rendering API. No concrete format or character persistence dependency. */
export { CharacterVisual, type CharacterVisualProps } from "./CharacterVisual";
export { SpriteMouthMedia } from "./SpriteMouthMedia";
export { TransitionMedia } from "./TransitionMedia";
export { avatarAssetUrl, avatarRuntimeAssetUrl } from "./assetUrl";
export { avatarFormat, registeredAvatarFormats, registerAvatarFormat } from "./registry";
export { routeAvatarVoice, routeAvatarMouthVisemes, routeAvatarSpeechEvent } from "./voiceRoute";
export {
  MOUTH_VISEME_KEYS,
  NEUTRAL_MOUTH_VISEMES,
  capMouthVisemes,
  smoothMouthVisemes,
  sumMouthVisemes,
} from "./mouthVisemes";
export { STATIC_AVATAR_TYPE } from "./contracts";
export {
  defaultVisualFraming,
  normalizeVisualFraming,
  visualFramingMinPosition,
  visualFramingMinRatio,
} from "./framing";
export type { VisualFraming } from "./framing";
export {
  FULL_HORIZONTAL_BOUNDS,
  horizontalTrimSurfaceStyle,
  isHorizontalTrimmed,
  measureAlphaHorizontalBounds,
} from "./spriteHorizontalBounds";
export type { HorizontalBounds } from "./spriteHorizontalBounds";
export type {
  ApplyMode,
  AvatarAttention,
  AvatarSpeechEvent,
  AvatarCapabilities,
  AvatarEditorProps,
  AvatarFormat,
  AvatarModule,
  AvatarMount,
  AvatarSession,
  CharacterVisualAsset,
  MouthVisemes,
  SuggestedAvatarState,
} from "./contracts";
