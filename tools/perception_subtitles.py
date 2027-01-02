"""Select likely subtitle lines from the spatial output of RapidOCR."""

from dataclasses import dataclass

from core.perception.policy import DEFAULT_SCREEN_OCR_POLICY, ScreenOcrPolicy


_PLAYER_LABELS = {
    "播放", "暂停", "倍速", "字幕", "全屏", "设置", "画质", "自动", "关闭弹幕", "开启弹幕",
    "play", "pause", "settings", "subtitles", "fullscreen", "auto",
}
_CURSOR_CHROME_LABELS = _PLAYER_LABELS | {
    "点赞", "收藏", "投币", "分享", "转发", "回复", "评论", "关注", "已关注", "复制", "确定", "取消",
}


@dataclass(frozen=True)
class _Line:
    text: str
    x: float
    y: float
    left: float
    right: float
    height: float


def select_screen_text(rows, *, policy: ScreenOcrPolicy = DEFAULT_SCREEN_OCR_POLICY) -> str:
    """Read confident text in the chosen image, including text away from the bottom."""
    lines = []
    for box, raw_text, confidence in rows or ():
        text = " ".join(str(raw_text).split())
        if confidence >= policy.min_confidence and text:
            xs, ys = zip(*box)
            lines.append((min(ys), min(xs), text[:120]))
    return _fit_page_lines(
        list(dict.fromkeys(text for _, _, text in sorted(lines))),
        max_chars=policy.page_text_max_chars,
    )


def _fit_page_lines(
    lines: list[str],
    *,
    max_chars: int = DEFAULT_SCREEN_OCR_POLICY.page_text_max_chars,
) -> str:
    """Drop the shortest lines first (menu labels, icons), so a full page keeps its body text."""
    excess = sum(len(line) + 1 for line in lines) - max_chars
    dropped: set[int] = set()
    for index in sorted(range(len(lines)), key=lambda i: (len(lines[i]), -i)):
        if excess <= 0:
            break
        dropped.add(index)
        excess -= len(lines[index]) + 1
    return "\n".join(line for index, line in enumerate(lines) if index not in dropped)


def is_text_page(
    boxes,
    *,
    width: int,
    height: int,
    policy: ScreenOcrPolicy = DEFAULT_SCREEN_OCR_POLICY,
) -> bool:
    """Detect a page: many lines sharing left edges. Floating comments and captions do not line up."""
    if width <= 0 or height <= 0:
        return False
    lefts = []
    for box in boxes:
        xs, ys = zip(*box)
        if max(xs) - min(xs) >= policy.page_line_aspect_ratio * (max(ys) - min(ys)):  # a lone icon or letter is not a line
            lefts.append(min(xs) / width)
    if len(lefts) < policy.page_min_rows:
        return False
    columns: list[list[float]] = []
    for left in sorted(lefts):
        if columns and left - columns[-1][0] <= policy.page_column_left_tolerance:
            columns[-1].append(left)
        else:
            columns.append([left])
    aligned = sum(len(column) for column in columns if len(column) >= policy.page_min_column_rows)
    return aligned >= len(lefts) * policy.page_aligned_ratio


def in_subtitle_area(box, *, width: int, height: int) -> bool:
    """Return True for a line placed and sized like a subtitle or a dialogue box."""
    if width <= 0 or height <= 0:
        return False
    xs, ys = zip(*box)
    left, right = min(xs) / width, max(xs) / width
    return (
        0.18 <= (min(xs) + max(xs)) / (2 * width) <= 0.80
        and left < 0.70
        and right > 0.25
        and 0.54 <= (min(ys) + max(ys)) / (2 * height) <= 0.96
        and 0.012 <= (max(ys) - min(ys)) / height <= 0.12
    )


def select_subtitles(
    rows,
    *,
    width: int,
    height: int,
    policy: ScreenOcrPolicy = DEFAULT_SCREEN_OCR_POLICY,
) -> str:
    """Keep lower-half subtitles or RPG/Galgame dialogue boxes in reading order."""
    if width <= 0 or height <= 0:
        return ""

    candidates: list[_Line] = []
    for box, raw_text, confidence in rows or ():
        text = " ".join(str(raw_text).split())
        if (
            confidence < policy.min_confidence or len(text) < 2 or text.casefold() in _PLAYER_LABELS
            or not any(char.isalpha() for char in text)
        ):
            continue
        xs, ys = zip(*box)
        left = min(xs) / width
        right = max(xs) / width
        x = (min(xs) + max(xs)) / (2 * width)
        y = (min(ys) + max(ys)) / (2 * height)
        line_height = (max(ys) - min(ys)) / height
        if in_subtitle_area(box, width=width, height=height):
            candidates.append(_Line(text[:120], x, y, left, right, line_height))

    if not candidates:
        return ""
    anchor = min(candidates, key=lambda line: 0.65 * abs(line.x - 0.5) + 0.35 * abs(line.y - 0.84))
    nearby = [
        line for line in candidates
        if abs(line.y - anchor.y) <= 2.4 * max(line.height, anchor.height)
        and (abs(line.x - anchor.x) <= 0.34 or abs(line.left - anchor.left) <= 0.08)
    ]
    nearby.sort(key=lambda line: (line.y, line.x))
    return "\n".join(dict.fromkeys(line.text for line in nearby))[:360]


def _join_reading_lines(lines: list[str]) -> str:
    if not lines:
        return ""
    out = lines[0]
    for nxt in lines[1:]:
        if not nxt:
            continue
        sep = " " if (out[-1].isascii() and nxt[0].isascii()) else ""
        out = f"{out}{sep}{nxt}"
    return out[:220]


def select_cursor_text(
    rows,
    *,
    width: int,
    height: int,
    policy: ScreenOcrPolicy = DEFAULT_SCREEN_OCR_POLICY,
) -> str:
    """Select the confident line(s) closest to the cursor center `(0.5, 0.5)` of a local ROI crop."""
    if width <= 0 or height <= 0:
        return ""

    scored: list[tuple[float, float, _Line]] = []
    for box, raw_text, confidence in rows or ():
        text = " ".join(str(raw_text).split())
        if (
            confidence < policy.min_confidence
            or len(text) < 2
            or text.casefold() in _CURSOR_CHROME_LABELS
            or not any(char.isalnum() for char in text)
        ):
            continue
        xs, ys = zip(*box)
        left = min(xs) / width
        right = max(xs) / width
        top = min(ys) / height
        bottom = max(ys) / height
        x = (left + right) / 2
        y = (top + bottom) / 2
        line_height = max(0.02, bottom - top)
        dy = 0.0 if top <= 0.5 <= bottom else min(abs(0.5 - top), abs(0.5 - bottom))
        dx = 0.0 if left <= 0.5 <= right else min(abs(0.5 - left), abs(0.5 - right))
        score = 0.75 * dy + 0.25 * dx
        scored.append((score, dy, _Line(text[:140], x, y, left, right, line_height)))

    if not scored:
        return ""
    _, anchor_dy, anchor = min(scored, key=lambda item: item[0])
    if anchor_dy > 0.36:
        return ""

    nearby = [
        line
        for _, _, line in scored
        if abs(line.y - anchor.y) <= 1.85 * max(line.height, anchor.height)
        and (abs(line.left - anchor.left) <= 0.16 or abs(line.x - anchor.x) <= 0.28)
    ]
    nearby.sort(key=lambda line: (line.y, line.x))
    unique_lines = list(dict.fromkeys(line.text for line in nearby))[:3]
    return _join_reading_lines(unique_lines)
