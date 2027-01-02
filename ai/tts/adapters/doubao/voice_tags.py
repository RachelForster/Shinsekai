"""The closed set of inline audio tags Doubao speech synthesis understands.

Doubao reads tags written as English words in half-width square brackets inside the text
(``[happy] 你好 [laughs]``). Emotion and delivery tags change how the rest of the text is
spoken, up to the next such tag; sound tags insert a sound (a laugh, a sigh) where they stand.
Anything else in brackets may be read out loud, so text is cleaned to this set before sending.
"""

from __future__ import annotations

from collections.abc import Mapping

from ai.tts.voice_tags import keep_known_inline_voice_tags

DOUBAO_VOICE_TAG_GROUPS: Mapping[str, tuple[str, ...]] = {
    "emotion": (
        "happy",
        "excited",
        "curious",
        "confident",
        "reassuring",
        "sympathetic",
        "surprised",
        "puzzled",
        "serious",
        "commanding",
        "pleading",
        "desperate",
        "indifferent",
        "bored",
        "sad",
        "distressed",
        "angry",
        "nervous",
        "fearful",
        "panicked",
        "disgusted",
        "disappointed",
        "hopeless",
        "frustrated",
        "worried",
        "embarrassed",
        "guilty",
        "sarcastic",
    ),
    "delivery": (
        "very low pitch",
        "low pitch",
        "high pitch",
        "very high pitch",
        "very slow",
        "slow",
        "fast",
        "very fast",
        "hurried",
        "stammering",
        "very quiet",
        "quiet",
        "loud",
        "very loud",
        "whispering",
        "soft",
        "shouting",
        "muttering",
        "weak",
        "tired",
        "in pain",
        "panting",
        "laughing",
        "crying",
        "thoughtful",
        "trembling",
    ),
    "sound": (
        "laughs",
        "chuckles",
        "giggles",
        "laughing hysterically",
        "scoffs",
        "whimpers",
        "cries",
        "sobs",
        "wails",
        "screams",
        "inhales",
        "inhales deeply",
        "gasps",
        "exhales",
        "exhales sharply",
        "sighs",
        "pants",
        "wheezing",
        "sniffs",
        "sneezes",
        "clears throat",
        "coughs",
        "grunts",
        "groans",
        "smacks lips",
        "clicks tongue",
        "yawns",
        "swallows",
    ),
}

_KNOWN_TAGS = tuple(tag for tags in DOUBAO_VOICE_TAG_GROUPS.values() for tag in tags)


def clean_doubao_voice_tags(text: str, *, keep_tags: bool = True) -> str:
    """Keep only the tags Doubao knows (written its way) and drop every other ``[...]``.

    With ``keep_tags`` off every tag is dropped. Markdown links ``[label](url)`` are left alone.
    """
    return keep_known_inline_voice_tags(text, _KNOWN_TAGS, keep_tags=keep_tags)


__all__ = ["DOUBAO_VOICE_TAG_GROUPS", "clean_doubao_voice_tags"]
