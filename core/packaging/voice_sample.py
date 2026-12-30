"""Publish immutable reference audio under the same recovery lease as other character assets."""

from contextlib import contextmanager
import os
import re
from pathlib import Path
from typing import Callable, Iterator

from core.media.asset_import import PendingAssetBatch, recover_asset_batches
from sdk.host.file_io import durable_mkdir, durable_rename, sync_directory
from sdk.host.path_utils import safe_child_path, safe_filename


_DESIGN_DIR = "voice_design"


def _parent(speech: Path, prefix: str) -> Path:
    component = safe_filename(prefix.strip())
    if not component or ":" in component:
        raise ValueError("Invalid speech directory")
    root = speech.resolve()
    parent = safe_child_path(root, Path(component) / _DESIGN_DIR)
    if parent != root / component / _DESIGN_DIR:
        raise ValueError("Redirected voice design directory")
    return parent


@contextmanager
def publish_voice_sample(speech: Path, prefix: str, audio: bytes) -> Iterator[Path]:
    """The caller commits the character while the batch lease is held."""
    parent = _parent(speech, prefix)
    durable_mkdir(parent)
    with PendingAssetBatch(parent) as batch:
        # Persist both the directory and its pending marker before writing the WAV.
        sync_directory(parent)
        sync_directory(batch.path)
        temp = batch.path / "sample.tmp"
        # .char archives flatten primary references into one models directory.
        final = batch.path / f"design_{batch.path.name.removeprefix('.batch-')}.wav"
        with temp.open("xb") as stream:
            stream.write(audio)
            stream.flush()
            os.fsync(stream.fileno())
        durable_rename(temp, final)
        try:
            yield final
        except Exception as error:
            # A store may report a durability error after making the row visible.
            if getattr(error, "published", False):
                batch.preserve()
            raise
        batch.commit()


def ignore_voice_design_batches(directory: str, names: list[str]) -> list[str]:
    """The package exporter bundles the active reference explicitly under models/."""
    if Path(directory).name != _DESIGN_DIR:
        return []
    return [name for name in names if re.fullmatch(r"\.batch-[0-9a-f]{32}(?:\.lock)?", name)]


def recover_voice_samples(speech: Path, referenced: Callable[[Path], bool]) -> None:
    """Only inspect our reserved import namespace, including deleted characters."""
    if not speech.is_dir():
        return
    for folder in speech.glob(f"*/{_DESIGN_DIR}"):
        try:
            parent = _parent(speech, folder.parent.name)
        except (OSError, ValueError):
            continue
        recover_asset_batches(parent, referenced)
