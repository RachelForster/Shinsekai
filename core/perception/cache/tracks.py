"""Visual and chronological subtitle tracks for Tier-1 Vision Memory."""

from __future__ import annotations

from collections.abc import Callable
from difflib import SequenceMatcher
import re
from unicodedata import normalize

from core.perception.models import SubtitleItem, TextObservationSource, VisualBeat
from core.perception.policy import DEFAULT_SCREEN_OCR_POLICY, ScreenOcrPolicy

TEXT_SOURCE_PRIORITY: dict[str, int] = {
    "highlight": 3,
    "subtitle": 2,
    "cursor": 1,
    "page": 1,
}
TEXT_SOURCE_LABELS: dict[str, str] = {
    "highlight": "高亮",
    "subtitle": "字幕",
    "cursor": "手边文字",
    "page": "屏幕文字",
}


def text_source_priority(source: str) -> int:
    return TEXT_SOURCE_PRIORITY.get(str(source or "subtitle"), 2)


def text_source_label(source: str) -> str:
    return TEXT_SOURCE_LABELS.get(str(source or "subtitle"), "字幕")

_QUOTED_SUBTITLE_RE = re.compile(
    r"(?:画面|屏幕)?(?:下方|底部|上方)?的?有?字幕"
    r"(?:显示|写着|写道|是|为)?[：:\s]*[“「『\"‘'][^”」』\"’'\n]+[”」』\"’']"
)
_SUBTITLE_CLAUSE_PREFIX_RE = re.compile(
    r"^(?:画面|屏幕)?(?:下方|底部|上方)?的?有?字幕(?:显示|写着|写道|是|为)"
)
_LEADING_VISUAL_PREFIX_RE = re.compile(
    r"^(?:当前|右侧|右边)(?:的)?画面(?:中|里)?(?:显示|为|是)?[：:\s]*"
)
_CLAUSE_SPLIT_RE = re.compile(r"([^，,。；;！？!?\n]+)([，,。；;！？!?\n]*)")
_ASCII_DIGITS_RE = re.compile(r"\d+(?:\.\d+)?%?")


def observation_key(text: str) -> str:
    """Normalize text to casefolded alphanumeric characters for structural comparison."""
    return "".join(ch for ch in normalize("NFKC", str(text or "")).casefold() if ch.isalnum())


def digits_signature(text: str) -> tuple[str, ...]:
    """Extract numeric tokens so numeric changes (e.g. `90` -> `10`) are never merged."""
    return tuple(_ASCII_DIGITS_RE.findall(normalize("NFKC", str(text or ""))))


def is_near_identical(left: str, right: str, *, threshold: float = 0.90) -> bool:
    """Return True only when two observations are structurally identical or 1-char jitter."""
    left_key = observation_key(left)
    right_key = observation_key(right)
    if not left_key or not right_key:
        return False
    if left_key == right_key:
        return True
    if digits_signature(left) != digits_signature(right):
        return False
    return (
        min(len(left_key), len(right_key)) >= 6
        and SequenceMatcher(None, left_key, right_key).ratio() >= threshold
    )


def is_ambient_reaction_bark(bark: str) -> bool:
    """Return True for silent ellipses or `（看着……）` ambient bubbles that aren't spoken lines."""
    clean = str(bark or "").strip()
    if not clean or clean in {"……", "...", "…", "……！", "……？"}:
        return True
    return (clean.startswith("（") and clean.endswith("）")) or (
        clean.startswith("(") and clean.endswith(")")
    )


def clean_visual_summary(text: str, subtitle_keys: set[str]) -> str:
    """Strip clauses that merely transcribe an OCR subtitle already tracked on the subtitle track."""
    stripped = _QUOTED_SUBTITLE_RE.sub("", str(text or ""))
    whole_key = observation_key(stripped)
    if not whole_key or whole_key in subtitle_keys:
        return ""
    kept: list[str] = []
    for clause, sep in _CLAUSE_SPLIT_RE.findall(stripped):
        clean_clause = _LEADING_VISUAL_PREFIX_RE.sub("", clause.strip())
        key = observation_key(clean_clause)
        if not key or _SUBTITLE_CLAUSE_PREFIX_RE.match(clean_clause):
            continue
        if key in subtitle_keys or (
            len(key) >= 6
            and any(
                key in sub or (sub in key and len(key) - len(sub) <= 5)
                for sub in subtitle_keys
            )
        ):
            continue
        kept.append(clean_clause + sep)
    return "".join(kept).strip(" ，,；;\n")


def register_visual_clauses(
    text: str,
    seen_clauses: list[tuple[str, tuple[str, ...]]],
) -> None:
    """Record normalized `(key, digits)` pairs for each clause in `text`."""
    for clause, _sep in _CLAUSE_SPLIT_RE.findall(str(text or "")):
        clean_clause = _LEADING_VISUAL_PREFIX_RE.sub("", clause.strip())
        key = observation_key(clean_clause)
        if key:
            seen_clauses.append((key, digits_signature(clean_clause)))


def dedupe_incremental_visual_clauses(
    text: str,
    seen_clauses: list[tuple[str, tuple[str, ...]]],
    *,
    similarity_threshold: float = 0.84,
) -> str:
    """Strip visual clauses already stated in the scene anchor or earlier beats, registering new ones."""
    kept: list[str] = []
    for clause, sep in _CLAUSE_SPLIT_RE.findall(str(text or "")):
        clean_clause = _LEADING_VISUAL_PREFIX_RE.sub("", clause.strip())
        key = observation_key(clean_clause)
        if not key:
            continue
        digits = digits_signature(clean_clause)
        duplicate = False
        for prev_key, prev_digits in seen_clauses:
            if key == prev_key:
                duplicate = True
                break
            if digits != prev_digits:
                continue
            if len(key) >= 5 and key in prev_key:
                duplicate = True
                break
            if (
                min(len(key), len(prev_key)) >= 6
                and SequenceMatcher(None, key, prev_key).ratio() >= similarity_threshold
            ):
                duplicate = True
                break
        if duplicate:
            continue
        seen_clauses.append((key, digits))
        kept.append(clean_clause + sep)
    return "".join(kept).strip(" ，,；;\n")


def _page_line_keys(
    page: str,
    *,
    separator: str = DEFAULT_SCREEN_OCR_POLICY.page_line_separator,
) -> set[str]:
    return {key for line in page.split(separator) if (key := observation_key(line))}


class SubtitleTrack:
    """Chronological OCR subtitle / highlight / cursor-text buffer with priority merging."""

    def __init__(
        self,
        *,
        max_items: int,
        max_chars: int = 0,
        ocr_policy: ScreenOcrPolicy = DEFAULT_SCREEN_OCR_POLICY,
    ) -> None:
        self.max_items = max(4, int(max_items))
        self.max_chars = max(0, int(max_chars))
        self.ocr_policy = ocr_policy
        self.items: list[SubtitleItem] = []
        self.last_raw_text: str = ""
        self.last_raw_by_source: dict[str, str] = {}

    def total_chars(self) -> int:
        return sum(len(item.text) for item in self.items)

    def evict_excess_chars(
        self,
        max_chars: int,
        on_evict: Callable[[float, str, str], None],
    ) -> int:
        limit = max(0, int(max_chars))
        if limit <= 0:
            return 0
        evicted_count = 0
        total = self.total_chars()
        while len(self.items) > 1 and total > limit:
            evicted = self.items.pop(0)
            total -= len(evicted.text)
            on_evict(evicted.timestamp, text_source_label(evicted.source), evicted.text)
            evicted_count += 1
        return evicted_count

    def subtitle_keys(self, *, recent: int = 12) -> set[str]:
        return {
            key
            for item in self.items[-recent:]
            if item.source != "page" and len(key := observation_key(item.text)) >= 4
        }

    def record_text(
        self,
        raw_text: str,
        *,
        captured_at: float,
        alloc_seq: Callable[[], int],
        on_evict: Callable[[float, str, str], None],
        source: TextObservationSource = "subtitle",
    ) -> bool:
        if source == "page":
            return self._record_page(
                raw_text, captured_at=captured_at, alloc_seq=alloc_seq, on_evict=on_evict
            )
        trimmed = str(raw_text or "").strip()[:320]
        if not trimmed:
            self.last_raw_by_source[source] = ""
            if source == "subtitle":
                self.last_raw_text = ""
            return False
        prev_raw = self.last_raw_text if source == "subtitle" else self.last_raw_by_source.get(source, "")
        if trimmed == prev_raw and self.items:
            return False
        self.last_raw_by_source[source] = trimmed
        if source == "subtitle":
            self.last_raw_text = trimmed

        changed = False
        for raw_line in trimmed.splitlines():
            line = raw_line.strip()
            if line and self._insert_line(
                line,
                captured_at=captured_at,
                alloc_seq=alloc_seq,
                on_evict=on_evict,
                source=source,
            ):
                changed = True
        return changed

    def _record_page(
        self,
        raw_text: str,
        *,
        captured_at: float,
        alloc_seq: Callable[[], int],
        on_evict: Callable[[float, str, str], None],
    ) -> bool:
        """Keep only the latest page: a page read again replaces itself instead of piling up."""
        ocr_policy = self.ocr_policy
        separator = ocr_policy.page_line_separator
        lines = [" ".join(line.split()) for line in str(raw_text or "").splitlines()]
        text = separator.join(dict.fromkeys(filter(None, lines)))[: ocr_policy.page_text_max_chars]
        keys = _page_line_keys(text, separator=separator)
        if not keys:
            return False
        previous = next((item for item in reversed(self.items) if item.source == "page"), None)
        shared = 0.0
        if previous is not None:
            if previous.timestamp > captured_at:
                return False
            old_keys = _page_line_keys(previous.text, separator=separator)
            shared = len(keys & old_keys) / max(1, len(keys | old_keys))
            self.items.remove(previous)
            if shared < ocr_policy.page_evict_similarity:
                on_evict(previous.timestamp, text_source_label("page"), previous.text)
        # A clock or one misread character is not news; a scrolled or different page is.
        same_page = previous is not None and shared >= ocr_policy.page_same_similarity
        seq = previous.seq if same_page and previous is not None else alloc_seq()
        self.items.append(SubtitleItem(seq=seq, timestamp=captured_at, text=text, source="page"))
        self.items.sort(key=lambda item: (item.timestamp, item.seq))
        return not same_page

    def _insert_line(
        self,
        line: str,
        *,
        captured_at: float,
        alloc_seq: Callable[[], int],
        on_evict: Callable[[float, str, str], None],
        source: TextObservationSource = "subtitle",
    ) -> bool:
        clean = line[:180]
        key = observation_key(clean)
        if not key:
            return False
        digits = digits_signature(clean)
        new_prio = text_source_priority(source)

        for item in reversed(self.items[-6:]):
            dt = abs(captured_at - item.timestamp)
            item_key = observation_key(item.text)
            old_prio = text_source_priority(item.source)
            if key == item_key:
                if new_prio > old_prio:
                    item.source = source
                    item.text = clean
                    item.timestamp = max(item.timestamp, captured_at)
                    item.seq = alloc_seq()
                    return True
                item.timestamp = max(item.timestamp, captured_at)
                return False

            if new_prio > old_prio and dt <= 30.0 and digits == digits_signature(item.text):
                if len(item_key) >= 3 and item_key in key:
                    item.source = source
                    item.text = clean
                    item.timestamp = max(item.timestamp, captured_at)
                    item.seq = alloc_seq()
                    return True
            elif new_prio < old_prio and dt <= 12.0:
                if len(key) >= 3 and key in item_key:
                    return False
                if is_near_identical(item.text, clean, threshold=0.90):
                    return False
            elif dt <= 4.5 and digits == digits_signature(item.text):
                # Typewriter prefix/substring expansion of the same text source
                if len(item_key) >= 3 and item_key in key:
                    item.text = clean
                    item.timestamp = max(item.timestamp, captured_at)
                    item.seq = alloc_seq()
                    return True
                if len(key) >= 3 and key in item_key and captured_at >= item.timestamp:
                    return False
                if dt <= 3.5 and is_near_identical(item.text, clean, threshold=0.90):
                    if len(clean) >= len(item.text):
                        item.text = clean
                    item.timestamp = max(item.timestamp, captured_at)
                    return False

        entry = SubtitleItem(seq=alloc_seq(), timestamp=captured_at, text=clean, source=source)
        self.items.append(entry)
        if len(self.items) >= 2 and self.items[-2].timestamp > entry.timestamp:
            self.items.sort(key=lambda s: (s.timestamp, s.seq))
        while len(self.items) > self.max_items:
            evicted = self.items.pop(0)
            on_evict(evicted.timestamp, text_source_label(evicted.source), evicted.text)
        if self.max_chars > 0:
            self.evict_excess_chars(self.max_chars, on_evict)
        return True

    def recent_lines(self, *, now: float, limit: int = 4, max_age_sec: float = 45.0) -> list[str]:
        cutoff = now - max_age_sec if max_age_sec > 0 else 0.0
        matching = [
            item.text for item in self.items if item.source != "page" and item.timestamp >= cutoff
        ]
        return matching[-max(1, int(limit)) :]

    def evict_older_than(
        self,
        cutoff_ts: float,
        on_evict: Callable[[float, str, str], None],
    ) -> int:
        evicted_count = 0
        while self.items and self.items[0].timestamp < cutoff_ts:
            evicted = self.items.pop(0)
            on_evict(evicted.timestamp, text_source_label(evicted.source), evicted.text)
            evicted_count += 1
        return evicted_count

    def reset_raw_tracking(self) -> None:
        self.last_raw_text = ""
        self.last_raw_by_source.clear()

    def clear(self, *, preserve_highlights: bool = False) -> None:
        if preserve_highlights:
            self.items = [item for item in self.items if item.source == "highlight"]
            self.last_raw_text = ""
            self.last_raw_by_source.pop("subtitle", None)
            self.last_raw_by_source.pop("cursor", None)
            return
        self.items.clear()
        self.reset_raw_tracking()


class VisualTrack:
    """Scene anchor + incremental `detail` / `cut` visual beats."""

    def __init__(self, *, max_beats: int) -> None:
        self.max_beats = max(2, int(max_beats))
        self.beats: list[VisualBeat] = []
        self.scene_anchor: str = ""
        self.scene_anchor_first_at: float = 0.0
        self.scene_anchor_at: float = 0.0
        self.scene_anchor_seq: int = 0
        self.current_digest: str = ""
        self.current_digest_at: float = 0.0

    def record_visual(
        self,
        cleaned_visual: str,
        *,
        visual_change: str,
        salience: float,
        now: float,
        alloc_seq: Callable[[], int],
        on_evict: Callable[[float, str, str], None],
    ) -> None:
        if not cleaned_visual:
            if self.scene_anchor and visual_change == "none":
                self.scene_anchor_at = max(self.scene_anchor_at, now)
            return
        beat_kind = "detail" if visual_change == "none" else visual_change

        matched = next(
            (
                b
                for b in reversed(self.beats[-4:])
                if is_near_identical(b.summary, cleaned_visual, threshold=0.84)
            ),
            None,
        )
        if matched is not None:
            matched.timestamp = max(matched.timestamp, now)
            matched.salience = max(matched.salience, salience)
            self.current_digest = matched.summary
            self.current_digest_at = matched.timestamp
            if visual_change == "cut" or not self.scene_anchor:
                if not self.scene_anchor or not is_near_identical(
                    self.scene_anchor, matched.summary, threshold=0.84
                ):
                    self.scene_anchor_first_at = now
                self.scene_anchor = matched.summary
                self.scene_anchor_at = matched.timestamp
            return

        if self.scene_anchor and is_near_identical(self.scene_anchor, cleaned_visual, threshold=0.84):
            self.scene_anchor_at = max(self.scene_anchor_at, now)
            self.current_digest = self.scene_anchor
            self.current_digest_at = self.scene_anchor_at
            return

        seq = alloc_seq()
        beat = VisualBeat(
            seq=seq,
            timestamp=now,
            kind=beat_kind,
            summary=cleaned_visual,
            salience=salience,
        )
        self.beats.append(beat)
        if len(self.beats) >= 2 and self.beats[-2].timestamp > now:
            self.beats.sort(key=lambda b: (b.timestamp, b.seq))
        self.current_digest = cleaned_visual
        self.current_digest_at = now
        if visual_change == "cut" or not self.scene_anchor:
            self.scene_anchor = cleaned_visual
            self.scene_anchor_first_at = now
            self.scene_anchor_at = now
            self.scene_anchor_seq = seq
        while len(self.beats) > self.max_beats:
            evicted = self.beats.pop(0)
            on_evict(evicted.timestamp, "画面", evicted.summary)

    def evict_older_than(
        self,
        cutoff_ts: float,
        on_evict: Callable[[float, str, str], None],
    ) -> int:
        evicted_count = 0
        while self.beats and self.beats[0].timestamp < cutoff_ts:
            evicted = self.beats.pop(0)
            on_evict(evicted.timestamp, "画面", evicted.summary)
            evicted_count += 1
        return evicted_count

    def clear(self) -> None:
        self.beats.clear()
        self.scene_anchor = ""
        self.scene_anchor_first_at = 0.0
        self.scene_anchor_at = 0.0
        self.scene_anchor_seq = 0
        self.current_digest = ""
        self.current_digest_at = 0.0
