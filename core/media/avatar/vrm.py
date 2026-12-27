"""VRM model and VRMA state validation; no renderer or character state here."""

from __future__ import annotations

import json
import math
import struct
from pathlib import Path

from sdk.adapters import ModelAssetAdapter, ModelBootstrapState, ModelCapabilities, ModelFiles
from sdk.host.path_utils import is_portable_relative_path, safe_child_path
from core.media.avatar.registry import builtin_avatar_format

_MAX_JSON_BYTES = 32 * 1024 * 1024
_ARMS_DOWN_SIN = math.sin(0.6)
_ARMS_DOWN_COS = math.cos(0.6)
_VRM0_PRESET_MAP = {
    "a": "aa",
    "e": "ee",
    "i": "ih",
    "o": "oh",
    "u": "ou",
    "blink": "blink",
    "joy": "happy",
    "angry": "angry",
    "sorrow": "sad",
    "fun": "relaxed",
    "lookup": "lookUp",
    "lookdown": "lookDown",
    "lookleft": "lookLeft",
    "lookright": "lookRight",
    "blink_l": "blinkLeft",
    "blink_r": "blinkRight",
    "neutral": "neutral",
}
_VRM_EMOTION_CANDIDATES: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("happy", ("happy",)),
    ("angry", ("angry",)),
    ("sad", ("sad",)),
    ("relaxed", ("relaxed",)),
    ("surprised", ("surprised", "surprise")),
)


def _extract_vrm_capabilities(document: dict) -> tuple[list[str], set[str]]:
    """Collect runtime expression names (matching three-vrm) and valid humanoid bone names."""
    extensions = document.get("extensions")
    if not isinstance(extensions, dict):
        return [], set()
    nodes = document.get("nodes")
    node_count = len(nodes) if isinstance(nodes, list) else None

    def valid_node(idx: object) -> bool:
        return type(idx) is int and idx >= 0 and (node_count is None or idx < node_count)

    expressions: list[str] = []
    seen_expressions: set[str] = set()
    bones: set[str] = set()

    def add_expression(name: object) -> None:
        if isinstance(name, str) and name and name not in seen_expressions:
            seen_expressions.add(name)
            expressions.append(name)

    vrm1 = extensions.get("VRMC_vrm")
    if isinstance(vrm1, dict):
        expr_section = vrm1.get("expressions")
        if isinstance(expr_section, dict):
            for bucket in ("preset", "custom"):
                entries = expr_section.get(bucket)
                if isinstance(entries, dict):
                    for name, spec in entries.items():
                        if isinstance(spec, dict):
                            add_expression(name)
        humanoid = vrm1.get("humanoid")
        human_bones = humanoid.get("humanBones") if isinstance(humanoid, dict) else None
        if isinstance(human_bones, dict):
            for bone_name, spec in human_bones.items():
                if isinstance(bone_name, str) and isinstance(spec, dict) and valid_node(spec.get("node")):
                    bones.add(bone_name)
        return expressions, bones

    vrm0 = extensions.get("VRM")
    if isinstance(vrm0, dict):
        master = vrm0.get("blendShapeMaster")
        groups = master.get("blendShapeGroups") if isinstance(master, dict) else None
        if isinstance(groups, list):
            for group in groups:
                if not isinstance(group, dict):
                    continue
                v0_preset = group.get("presetName")
                mapped = _VRM0_PRESET_MAP.get(v0_preset) if isinstance(v0_preset, str) else None
                add_expression(mapped if mapped is not None else group.get("name"))
        humanoid = vrm0.get("humanoid")
        human_bones = humanoid.get("humanBones") if isinstance(humanoid, dict) else None
        if isinstance(human_bones, list):
            for spec in human_bones:
                if isinstance(spec, dict) and isinstance(spec.get("bone"), str) and valid_node(spec.get("node")):
                    bones.add(spec["bone"])
    return expressions, bones


def read_glb(path: Path) -> dict:
    """Validate chunk boundaries and embedded buffers without loading binary data."""
    size = path.stat().st_size
    with path.open("rb") as stream:
        header = stream.read(12)
        if len(header) != 12:
            raise ValueError("Invalid GLB header")
        magic, version, declared_size = struct.unpack("<4sII", header)
        if magic != b"glTF" or version != 2 or declared_size != size:
            raise ValueError("Expected a GLB 2.0 file")
        chunk = stream.read(8)
        if len(chunk) != 8:
            raise ValueError("Missing GLB JSON")
        length, kind = struct.unpack("<II", chunk)
        if kind != 0x4E4F534A or length % 4 or length > min(size - 20, _MAX_JSON_BYTES):
            raise ValueError("Invalid GLB JSON chunk")
        payload = stream.read(length)
        if len(payload) != length:
            raise ValueError("Truncated GLB JSON")
        binary_length = None
        while stream.tell() < size:
            chunk = stream.read(8)
            if len(chunk) != 8:
                raise ValueError("Truncated GLB chunk header")
            length, kind = struct.unpack("<II", chunk)
            if length % 4 or length > size - stream.tell():
                raise ValueError("Invalid GLB chunk length")
            if kind == 0x4E4F534A:
                raise ValueError("Duplicate GLB JSON chunk")
            if kind == 0x004E4942:
                if binary_length is not None:
                    raise ValueError("Duplicate GLB BIN chunk")
                binary_length = length
            stream.seek(length, 1)
    try:
        value = json.loads(payload)
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ValueError("Invalid GLB JSON") from error
    if not isinstance(value, dict) or not isinstance(value.get("extensions"), dict):
        raise ValueError("Invalid glTF document")
    for key in ("buffers", "images"):
        entries = value.get(key, [])
        if not isinstance(entries, list):
            raise ValueError("Invalid glTF resources")
        for item in entries:
            if not isinstance(item, dict):
                raise ValueError("Invalid glTF resource")
            uri = item.get("uri", "")
            if not isinstance(uri, str) or (uri and not uri.startswith("data:")):
                raise ValueError("Export a self-contained VRM/VRMA")
    for index, buffer in enumerate(value.get("buffers", [])):
        length = buffer.get("byteLength")
        if type(length) is not int or length <= 0:
            raise ValueError("Invalid GLB buffer byteLength")
        if not buffer.get("uri"):
            if index != 0 or binary_length is None or not length <= binary_length <= length + 3:
                raise ValueError("GLB embedded buffer requires matching BIN data")
    return value


def package_file(model: Path, relative: str) -> Path:
    if (
        not is_portable_relative_path(relative)
        or any(char in relative for char in "\\:?#%\x00")
        or any(part in ("", ".", "..") for part in relative.split("/"))
    ):
        raise ValueError("Dependency must stay inside the model package")
    path = safe_child_path(model.resolve(strict=True).parent, relative)
    if not path.is_file():
        raise ValueError("Missing model dependency")
    return path


@builtin_avatar_format
class VrmAssetAdapter(ModelAssetAdapter):
    format_id = "vrm"
    capabilities = ModelCapabilities(mouth=True, blink=True, motion=True, sampling="single")

    def inspect(self, source: Path) -> ModelFiles:
        source = source.resolve(strict=True)
        if source.suffix.lower() != ".vrm":
            raise ValueError("Choose a .vrm model")
        if not {"VRM", "VRMC_vrm"}.intersection(read_glb(source)["extensions"]):
            raise ValueError("The model has no VRM extension")
        return ModelFiles(entry=source, files=(source,))

    def parse_state(self, model: Path, value: object) -> dict:
        optional = {"camera", "mouthExpression", "blinkExpression", "motionTiming"}
        if not isinstance(value, dict) or set(value) - optional != {"expressions", "bones", "motion"}:
            raise ValueError("State requires expressions, bones and motion")
        expressions, bones, motion = value["expressions"], value["bones"], value["motion"]
        if not isinstance(expressions, dict) or not isinstance(bones, dict) or not isinstance(motion, str):
            raise ValueError("Invalid VRM state types")

        def number(item: object) -> bool:
            return type(item) in (int, float) and math.isfinite(item)

        for name, weight in expressions.items():
            if not isinstance(name, str) or not name or not number(weight) or not 0 <= weight <= 1:
                raise ValueError("Expression weights must be finite numbers in [0, 1]")
        for name, quaternion in bones.items():
            if (
                not isinstance(name, str) or not name
                or not isinstance(quaternion, (list, tuple)) or len(quaternion) != 4
                or not all(number(component) for component in quaternion)
                or abs(sum(component * component for component in quaternion) - 1) > 0.01
            ):
                raise ValueError("Bones require normalized local XYZW quaternions")
        if motion:
            source = package_file(model, motion)
            motion_document = read_glb(source)
            if source.suffix.lower() != ".vrma" or "VRMC_vrm_animation" not in motion_document["extensions"]:
                raise ValueError("Expected a VRMA animation")
        result = {
            "expressions": dict(expressions),
            "bones": {name: list(quaternion) for name, quaternion in bones.items()},
            "motion": motion,
        }
        if "motionTiming" in value:
            timing = value["motionTiming"]
            keys = ("entryStart", "bodyStart", "bodyEnd", "exitEnd")
            if not motion or not isinstance(timing, dict) or set(timing) != set(keys):
                raise ValueError("Motion timing requires all four boundaries and an animation")
            previous = 0
            for key in keys:
                seconds = timing[key]
                if not number(seconds) or seconds < previous:
                    raise ValueError("Motion boundaries must be finite, non-negative and ordered")
                previous = seconds
            try:
                duration = max(
                    motion_document["accessors"][sampler["input"]]["max"][0]
                    for sampler in motion_document["animations"][0]["samplers"]
                )
            except (KeyError, IndexError, TypeError, ValueError) as error:
                raise ValueError("Motion timing requires a readable animation duration") from error
            if not number(duration) or duration <= 0 or timing["exitEnd"] > duration + 0.001:
                raise ValueError("Motion timing exceeds the animation duration")
            result["motionTiming"] = dict(timing)
        if "camera" in value:
            camera = value["camera"]
            limits = {"yaw": (-180, 180), "pitch": (-80, 80), "zoom": (0.25, 4),
                      "panX": (-1, 1), "panY": (-1, 1)}
            if not isinstance(camera, dict) or set(camera) != set(limits):
                raise ValueError("Invalid model camera fields")
            for key, (minimum, maximum) in limits.items():
                if not number(camera[key]) or not minimum <= camera[key] <= maximum:
                    raise ValueError(f"Invalid model camera {key}")
            result["camera"] = dict(camera)
        for key in ("mouthExpression", "blinkExpression"):
            if key in value:
                if not isinstance(value[key], str) or len(value[key]) > 200:
                    raise ValueError("Invalid VRM expression binding")
                result[key] = value[key]
        return result

    def state_files(self, model: Path, state: dict) -> tuple[Path, ...]:
        return (package_file(model, state["motion"]),) if state["motion"] else ()

    def import_state(self, model: Path, source: Path, relative_path: str, base_state: object) -> dict:
        if source.suffix.lower() != ".vrma" or "VRMC_vrm_animation" not in read_glb(source)["extensions"]:
            raise ValueError("Expected a VRMA animation")
        base = self.parse_state(model, base_state)
        # The first validation pass runs against the external file, before the
        # shared importer copies it. The second pass validates the managed copy.
        if (
            not is_portable_relative_path(relative_path)
            or any(char in relative_path for char in "\\:?#%")
            or any(part in ("", ".", "..") for part in relative_path.split("/"))
            or not relative_path.lower().endswith(".vrma")
        ):
            raise ValueError("Invalid VRMA package path")
        # An imported clip has its own timeline, independent of the preview clip.
        base.pop("motionTiming", None)
        return {**base, "motion": relative_path}

    def default_states(self, model: Path) -> tuple[ModelBootstrapState, ...]:
        document = read_glb(model)
        expressions, bones = _extract_vrm_capabilities(document)
        # VRM 1.0 faces +Z and VRM 0.x faces -Z, so lowering an arm turns the opposite way.
        is_vrm1 = isinstance(document["extensions"].get("VRMC_vrm"), dict)
        left_sin = -_ARMS_DOWN_SIN if is_vrm1 else _ARMS_DOWN_SIN
        base_bones: dict[str, list[float]] = {}
        if "leftUpperArm" in bones:
            base_bones["leftUpperArm"] = [0.0, 0.0, left_sin, _ARMS_DOWN_COS]
        if "rightUpperArm" in bones:
            base_bones["rightUpperArm"] = [0.0, 0.0, -left_sin, _ARMS_DOWN_COS]

        by_lower: dict[str, str] = {}
        for name in expressions:
            by_lower.setdefault(name.lower(), name)

        matched: list[tuple[str, str]] = []
        used: set[str] = set()
        for tag_key, aliases in _VRM_EMOTION_CANDIDATES:
            actual = next((by_lower[alias] for alias in aliases if alias in by_lower and by_lower[alias] not in used), None)
            if actual:
                used.add(actual)
                matched.append((tag_key, actual))

        if not base_bones and not matched:
            return ()

        states: list[ModelBootstrapState] = [
            ModelBootstrapState(
                state={"expressions": {}, "bones": {k: list(v) for k, v in base_bones.items()}, "motion": ""},
                tag_key="neutral",
            )
        ]
        for tag_key, expr_name in matched:
            states.append(
                ModelBootstrapState(
                    state={
                        "expressions": {expr_name: 1.0},
                        "bones": {k: list(v) for k, v in base_bones.items()},
                        "motion": "",
                    },
                    tag_key=tag_key,
                )
            )
        return tuple(states)
