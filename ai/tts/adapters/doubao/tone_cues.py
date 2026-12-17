"""Tone segments for voices cloned for Doubao 2.0: ``<cot text=语气>台词</cot>``.

Voices cloned for 2.0 (Seed-ICL 2.0) read ``[tag]`` cues out loud. What they follow is a short
natural-language tone per span of text, written as ``<cot text=委屈地小声抱怨>…</cot>``, on the
expressive model with the tag parser on. A request with more than two such spans loses most of
its expression, so a line goes out as several requests of at most two spans each and the audio
is joined.
"""

from __future__ import annotations

from collections.abc import Iterable
import io
import re
import struct
import wave

TONE_SEGMENT_RE = re.compile(r"<cot\s+text=([^<>]*)>(.*?)</cot>", re.DOTALL)
_STRAY_COT_RE = re.compile(r"</?cot\b[^<>]*>")
_TONE_UNSAFE_RE = re.compile(r"[<>=\"'`\[\]{}()（）\r\n\t]+")
EXPRESSIVE_MODEL = "seed-tts-2.0-expressive"
MAX_SEGMENTS_PER_REQUEST = 2
MAX_TONE_CHARS = 24


def clean_tone(tone: str) -> str:
    """A tone description safe to put inside ``<cot text=…>``, or ``""``."""
    clean = re.sub(r"\s+", " ", _TONE_UNSAFE_RE.sub(" ", str(tone or ""))).strip()
    return clean[:MAX_TONE_CHARS].strip()


def format_tone_segments(segments: Iterable[tuple[str, str]]) -> str:
    """``(tone, text)`` spans as one voiced text; a span without a tone stays plain."""
    parts: list[str] = []
    for tone, text in segments:
        clean = clean_tone(tone)
        body = strip_tone_segments(str(text or ""))
        parts.append(f"<cot text={clean}>{body}</cot>" if clean and body.strip() else body)
    return "".join(parts)


def has_tone_segments(text: str) -> bool:
    return bool(TONE_SEGMENT_RE.search(str(text or "")))


def strip_tone_segments(text: str) -> str:
    """The words alone, every ``<cot>`` wrapper removed."""
    unwrapped = TONE_SEGMENT_RE.sub(lambda match: match.group(2), str(text or ""))
    return _STRAY_COT_RE.sub("", unwrapped)


def split_tone_requests(text: str, per_request: int = MAX_SEGMENTS_PER_REQUEST) -> list[str]:
    """Cut ``text`` into request texts holding at most ``per_request`` tone spans each.

    Plain text between spans stays with the request before it.
    """
    limit = max(1, int(per_request))
    raw = str(text or "")
    requests: list[str] = []
    current = ""
    count = 0
    pos = 0
    for match in TONE_SEGMENT_RE.finditer(raw):
        current += raw[pos : match.start()]
        if count == limit:
            requests.append(current)
            current, count = "", 0
        current += match.group(0)
        count += 1
        pos = match.end()
    current += raw[pos:]
    requests.append(current)
    return [piece for piece in requests if strip_tone_segments(piece).strip()]


def _strip_id3(data: bytes) -> bytes:
    """MP3 frames alone: a leading ID3v2 tag and a trailing ID3v1 tag removed."""
    body = data
    if len(body) >= 10 and body[:3] == b"ID3":
        size = 0
        for byte in body[6:10]:
            size = (size << 7) | (byte & 0x7F)
        body = body[10 + size + (10 if body[5] & 0x10 else 0) :]
    if len(body) >= 128 and body[-128:-125] == b"TAG":
        body = body[:-128]
    return body


def _join_wav(parts: list[bytes]) -> bytes | None:
    frames: list[bytes] = []
    params = None
    for part in parts:
        try:
            with wave.open(io.BytesIO(part), "rb") as reader:
                current = (reader.getnchannels(), reader.getsampwidth(), reader.getframerate())
                chunk = reader.readframes(reader.getnframes())
        except (wave.Error, EOFError, struct.error):
            return None
        if not chunk or (params is not None and current != params):
            return None
        params = current
        frames.append(chunk)
    if params is None:
        return None
    out = io.BytesIO()
    with wave.open(out, "wb") as writer:
        writer.setnchannels(params[0])
        writer.setsampwidth(params[1])
        writer.setframerate(params[2])
        writer.writeframes(b"".join(frames))
    return out.getvalue()


def can_join_audio(audio_format: str) -> bool:
    return str(audio_format or "").lower() in {"mp3", "wav"}


def join_audio(parts: list[bytes], audio_format: str) -> bytes | None:
    """One audio file from ``parts`` in order, or ``None`` when the format cannot be joined."""
    if not parts:
        return None
    if len(parts) == 1:
        return parts[0]
    fmt = str(audio_format or "").lower()
    if fmt == "mp3":
        head = parts[0]
        if len(head) >= 128 and head[-128:-125] == b"TAG":
            head = head[:-128]
        return head + b"".join(_strip_id3(part) for part in parts[1:])
    if fmt == "wav":
        return _join_wav(parts)
    return None


__all__ = [
    "EXPRESSIVE_MODEL",
    "MAX_SEGMENTS_PER_REQUEST",
    "MAX_TONE_CHARS",
    "TONE_SEGMENT_RE",
    "can_join_audio",
    "clean_tone",
    "format_tone_segments",
    "has_tone_segments",
    "join_audio",
    "split_tone_requests",
    "strip_tone_segments",
]
