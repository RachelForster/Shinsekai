"""Decode bounded audio in memory. Never let the demuxer follow URLs or playlists."""

import io
import wave

from sdk.exception import AppError


def require_decoder():
    """Fail before a paid request when the local runtime cannot decode a preview."""
    try:
        import av
        import numpy as np
    except ImportError:
        raise AppError("voice_design.decoder") from None

    return av, np


def normalize_sample(data: bytes) -> bytes:
    av, np = require_decoder()
    if not data or len(data) > 6 * 1024 * 1024:
        raise AppError("voice_design.audio")
    fmt = "wav" if data.startswith(b"RIFF") else "mp3"
    pcm = bytearray()
    rate = 24000
    try:
        resampler = av.AudioResampler(format="s16", layout="mono", rate=rate)
        with av.open(io.BytesIO(data), format=fmt) as src:
            def append(frame):
                for out in resampler.resample(frame):
                    if len(pcm) + out.samples * 2 > rate * 2 * 60:
                        raise AppError("voice_design.audio")
                    pcm.extend(out.to_ndarray().astype("<i2", copy=False).tobytes())

            for frame in src.decode(audio=0):
                append(frame)
            append(None)
    except (ValueError, OSError, IndexError, OverflowError, RuntimeError):
        raise AppError("voice_design.audio") from None
    if len(pcm) < rate // 2 or not np.any(np.frombuffer(pcm, dtype="<i2")):
        raise AppError("voice_design.audio")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as out:
        out.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        out.writeframes(pcm)
    return buf.getvalue()
