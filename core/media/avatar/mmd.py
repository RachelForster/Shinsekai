"""PMX model package and morph-state adapter for Babylon MMD."""

from __future__ import annotations

import math
from functools import lru_cache
from pathlib import Path

from sdk.adapters import ModelAssetAdapter, ModelBootstrapState, ModelCapabilities, ModelFiles
from sdk.host.path_utils import is_portable_relative_path, safe_child_path
from core.media.avatar.pmx import inspect_pmx, PmxInspection, PmxMorphInfo
from core.media.avatar.mmd_motion import inspect_motion
from core.media.avatar.registry import builtin_avatar_format

_DEFAULT_CAMERA = {"yaw": 0, "pitch": 0, "zoom": 1, "panX": 0, "panY": 0}
_MOUTH_MORPH_ALIASES = ("あ", "口開", "mouth open", "a", "aa")
_BLINK_MORPH_ALIASES = ("まばたき", "瞬き", "blink", "eye close")
_MMD_EMOTION_CANDIDATES: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("happy", ("笑い", "笑顔", "にこり", "にっこり", "happy", "smile", "joy", "laugh")),
    ("angry", ("怒り", "怒る", "怒", "angry", "anger", "mad")),
    ("sad", ("困る", "悲しい", "悲しみ", "泣き", "sad", "sorrow", "troubled", "cry")),
    ("surprised", ("びっくり", "驚き", "驚く", "驚", "surprised", "surprise", "shock")),
    ("shy", ("照れ", "赤面", "恥ずかしい", "blush", "shy", "embarrassed")),
    ("wink", ("ウィンク", "ウインク", "ウィンク右", "ウィンク左", "ウィンク２", "wink", "wink right", "wink left")),
    ("relaxed", ("なごみ", "穏やか", "relaxed", "calm", "gentle")),
)


def _match_morph(
    morph_infos: tuple[PmxMorphInfo, ...],
    aliases: tuple[str, ...],
    *,
    fallback_panel: int | None = None,
    excluded: set[str] | None = None,
) -> str:
    if fallback_panel is not None:
        # Match the renderer's first named control, then the first matching panel.
        # Only the first occurrence of a PMX name is exposed to the renderer.
        seen: set[str] = set()
        fallback = None
        for info in morph_infos:
            if info.name in seen or len(info.name) > 200:
                continue
            seen.add(info.name)
            if info.name.lower() in aliases or info.english_name.lower() in aliases:
                return info.name
            if info.panel == fallback_panel and fallback is None:
                fallback = info.name
        return fallback or ""
    blocked = excluded or set()
    usable = [info for info in morph_infos if info.name and len(info.name) <= 200 and info.name not in blocked]
    for alias in aliases:
        target = alias.lower()
        for info in usable:
            if info.name.lower() == target or info.english_name.lower() == target:
                return info.name
    return ""


@lru_cache(maxsize=128)
def _metadata(model: Path, mtime_ns: int, size: int) -> PmxInspection:
    return inspect_pmx(model.read_bytes())


def _validate_motion(model: Path, source: Path) -> None:
    # Only mutation/package-validation paths parse presets; never retain the
    # full target-name sets in a long-lived authorization cache.
    targets = inspect_motion(source)
    stat = model.stat()
    known = _metadata(model, stat.st_mtime_ns, stat.st_size)
    if not (targets.bones & known.bones or targets.morphs & known.morphs):
        raise ValueError("MMD preset has no tracks matching this model")


@lru_cache(maxsize=128)
def _cached_texture_paths(model: Path, mtime_ns: int, size: int) -> tuple[Path, ...]:
    # model_file authorizes every texture request independently; avoid parsing
    # the same (potentially large) PMX once per image.
    _ = (mtime_ns, size)
    paths: list[Path] = []
    for texture in _metadata(model, mtime_ns, size).textures:
        raw = texture.replace("\\", "/")
        if not raw:
            continue
        if (
            not is_portable_relative_path(raw)
            or any(char in raw for char in ":?#%")
            or any(part in ("", ".", "..") for part in raw.split("/"))
        ):
            raise ValueError("PMX texture must be a relative package path")
        path = safe_child_path(model.parent, raw)
        if not path.is_file():
            raise FileNotFoundError(raw)
        paths.append(path)
    return tuple(dict.fromkeys(paths))


def _texture_paths(model: Path) -> tuple[Path, ...]:
    stat = model.stat()
    return _cached_texture_paths(model, stat.st_mtime_ns, stat.st_size)


@builtin_avatar_format
class MmdAdapter(ModelAssetAdapter):
    format_id = "mmd"
    capabilities = ModelCapabilities(mouth=True, blink=True, motion=True)

    def inspect(self, source: Path) -> ModelFiles:
        source = source.resolve(strict=True)
        if source.is_dir():
            entries = list(source.rglob("*.pmx"))
            if len(entries) != 1:
                raise ValueError("Select one .pmx explicitly")
            source = entries[0]
        if source.suffix.lower() != ".pmx":
            raise ValueError("MMD requires a .pmx entry")
        return ModelFiles(entry=source, files=(source, *_texture_paths(source)))

    def parse_state(self, model: Path, value: object) -> dict:
        if not isinstance(value, dict) or set(value) - {"camera", "motion", "motionBase"} != {"morphs", "mouthMorph", "blinkMorph"}:
            raise ValueError("MMD state requires morphs, mouthMorph, blinkMorph")
        morphs = value["morphs"]
        if not isinstance(morphs, dict) or len(morphs) > 512:
            raise ValueError("Invalid MMD morphs")
        for name, weight in morphs.items():
            if (
                not isinstance(name, str) or not name or len(name) > 200
                or not isinstance(weight, (int, float)) or isinstance(weight, bool)
                or not math.isfinite(weight) or not 0 <= weight <= 1
            ):
                raise ValueError("MMD morph weights must be finite numbers between 0 and 1")
        for key in ("mouthMorph", "blinkMorph"):
            if not isinstance(value[key], str) or len(value[key]) > 200:
                raise ValueError(f"Invalid MMD {key}")
        camera = value.get("camera", {"yaw": 0, "pitch": 0, "zoom": 1, "panX": 0, "panY": 0})
        limits = {"yaw": (-180, 180), "pitch": (-80, 80), "zoom": (0.25, 4), "panX": (-1, 1), "panY": (-1, 1)}
        if not isinstance(camera, dict) or set(camera) != set(limits):
            raise ValueError("Invalid MMD camera fields")
        for key, (minimum, maximum) in limits.items():
            number = camera[key]
            if (not isinstance(number, (int, float)) or isinstance(number, bool)
                    or not math.isfinite(number) or not minimum <= number <= maximum):
                raise ValueError(f"Invalid MMD camera {key}")
        # The loader, not the backend file route, owns semantic morph names.
        self.inspect(model)
        result = {"morphs": dict(morphs), "mouthMorph": value["mouthMorph"], "blinkMorph": value["blinkMorph"], "camera": dict(camera)}
        motion = value.get("motion", "")
        if not isinstance(motion, str):
            raise ValueError("Invalid MMD motion path")
        if motion:
            if (not is_portable_relative_path(motion) or any(char in motion for char in "\\:?#%")
                    or any(ord(char) < 32 for char in motion)
                    or any(part in ("", ".", "..") for part in motion.split("/"))):
                raise ValueError("MMD motion must be a relative package path")
            source = safe_child_path(model.parent, motion)
            _validate_motion(model, source)
            result["motion"] = motion
        motion_base = value.get("motionBase")
        if motion_base is not None:
            if motion_base != "resting" or not motion:
                raise ValueError("MMD motionBase requires a motion and must be resting")
            result["motionBase"] = motion_base
        return result

    def state_files(self, model: Path, state: dict) -> tuple[Path, ...]:
        return (safe_child_path(model.parent, state["motion"]),) if state.get("motion") else ()

    def import_state(self, model: Path, source: Path, relative_path: str, base_state: object) -> dict:
        _validate_motion(model, source)
        base = self.parse_state(model, base_state)
        # Imported VPD/VMD tracks are authored as absolute poses, unlike generated motions.
        base.pop("motionBase", None)
        return {**base, "motion": relative_path}

    def default_states(self, model: Path) -> tuple[ModelBootstrapState, ...]:
        stat = model.stat()
        morph_infos = _metadata(model, stat.st_mtime_ns, stat.st_size).morph_infos
        if not morph_infos:
            return ()
        mouth_morph = _match_morph(morph_infos, _MOUTH_MORPH_ALIASES, fallback_panel=3)
        blink_morph = _match_morph(morph_infos, _BLINK_MORPH_ALIASES, fallback_panel=2)
        used = {name for name in (mouth_morph, blink_morph) if name}
        matched: list[tuple[str, str]] = []
        for tag_key, aliases in _MMD_EMOTION_CANDIDATES:
            morph_name = _match_morph(morph_infos, aliases, excluded=used)
            if morph_name:
                used.add(morph_name)
                matched.append((tag_key, morph_name))
        if not mouth_morph and not blink_morph and not matched:
            return ()

        def build(morphs: dict[str, float]) -> dict:
            return {
                "morphs": morphs,
                "mouthMorph": mouth_morph,
                "blinkMorph": blink_morph,
                "camera": dict(_DEFAULT_CAMERA),
            }

        states: list[ModelBootstrapState] = [ModelBootstrapState(state=build({}), tag_key="neutral")]
        for tag_key, morph_name in matched:
            states.append(ModelBootstrapState(state=build({morph_name: 1.0}), tag_key=tag_key))
        return tuple(states)
