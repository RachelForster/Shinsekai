"""Stage an in-memory sample only for the lifetime of the existing voice import."""

from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Iterator


@contextmanager
def staged_voice_sample(audio: bytes) -> Iterator[Path]:
    with TemporaryDirectory(prefix="voice-design-") as folder:
        path = Path(folder) / "design.wav"
        path.write_bytes(audio)
        yield path
