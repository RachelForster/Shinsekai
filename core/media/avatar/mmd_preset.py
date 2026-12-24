"""Publish validated MMD states in a private model import or pending asset batch."""

import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile

from sdk.host.file_io import durable_mkdir, durable_rename
from sdk.host.path_utils import safe_child_path

from .mmd import MmdAdapter
from .state_dependencies import write_state_index


def _publish(root: Path, name: str, data: bytes) -> Path:
    destination = safe_child_path(root, name)
    durable_mkdir(destination.parent)
    with NamedTemporaryFile(dir=destination.parent, delete=False) as stream:
        temp = Path(stream.name)
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())
    durable_rename(temp, destination)
    return destination


def _save(model: Path, root: Path, name: str, value: dict) -> Path:
    adapter = MmdAdapter()
    parsed = adapter.parse_state(model, value)
    state = _publish(root, name, json.dumps(parsed, ensure_ascii=False, allow_nan=False).encode())
    write_state_index(adapter, model, state, parsed)
    return state


def create_default_idle(model: Path) -> Path:
    return _save(model, model.parent, "states/default-idle.json", {
        "morphs": {}, "mouthMorph": "", "blinkMorph": "",
    })


def stage_generated_motion(model: Path, directory: Path, base: dict, clip: bytes) -> Path:
    motion = _publish(directory, "motion.vmd", clip)
    return _save(model, directory, "state.json", {
        **base, "motion": motion.relative_to(model.parent).as_posix(), "motionBase": "resting",
    })
