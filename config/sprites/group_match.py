"""Match an outfit name a model wrote against a character's real sprite groups.

Models often write an outfit the way earlier turns named it ("毛衣" for "居家毛衣", "睡衣" for "睡裙") after the
groups were renamed. An exact name always wins; otherwise a near name is accepted only when exactly one group
fits it, so an unclear request still changes nothing.
"""

from __future__ import annotations

from collections.abc import Sequence

_DECORATION = " \t\r\n「」『』【】\"'“”‘’()（）[]<>《》"
_MIN_DISTINCT_SCORE = 1.0


def _clean(name: str) -> str:
    return str(name or "").strip(_DECORATION).casefold()


def _distinct_chars(text: str) -> set[str]:
    # Only ideographs and kana carry meaning on their own; Latin letters are matched by containment.
    return {ch for ch in text if not ch.isascii() and ch.isalnum()}


def _single_best(scores: dict[str, float], minimum: float) -> str | None:
    ranked = sorted(scores.items(), key=lambda item: item[1], reverse=True)
    if not ranked or ranked[0][1] < minimum:
        return None
    if len(ranked) > 1 and ranked[1][1] >= ranked[0][1]:
        return None
    return ranked[0][0]


def match_sprite_group_name(requested: str | None, groups: Sequence[str]) -> str | None:
    """Return the group ``requested`` names, or None when no single group fits it."""
    wanted = _clean(requested or "")
    if not wanted:
        return None
    cleaned = {group: _clean(group) for group in groups if _clean(group)}
    for group, name in cleaned.items():
        if name == wanted:
            return group

    # "毛衣" inside "居家毛衣", "女仆" inside "女仆装", "默认服装" around "默认".
    containing = [group for group, name in cleaned.items() if name in wanted or wanted in name]
    if len(containing) == 1:
        return containing[0]
    if len(containing) > 1:
        return None

    # Shared characters, each weighted by how few groups use it: "睡" (only in 睡裙) outweighs "衣".
    wanted_chars = _distinct_chars(wanted)
    group_chars = {group: _distinct_chars(name) for group, name in cleaned.items()}
    spread: dict[str, int] = {}
    for chars in group_chars.values():
        for ch in chars:
            spread[ch] = spread.get(ch, 0) + 1
    scores = {
        group: sum(1.0 / spread[ch] for ch in chars & wanted_chars)
        for group, chars in group_chars.items()
        if chars & wanted_chars
    }
    return _single_best(scores, _MIN_DISTINCT_SCORE)
