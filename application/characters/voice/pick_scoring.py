"""Candidate quality scoring and emotion-diversity selection for voice picking."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
import math
from pathlib import Path

from ai.asr.voice_emotion import VoiceEmotionAnalysis
from application.characters.voice.pipeline.reference_selection import (
    REF_MAX_SECONDS,
    REF_MIN_SECONDS,
    is_hallucinated_transcript,
)


@dataclass(frozen=True, slots=True)
class AnalyzedVoiceCandidate:
    """One duration-filtered audio clip scored by ONNX emotion and acoustic prosody."""

    path: Path
    analysis: VoiceEmotionAnalysis
    sidecar_text: str = ""
    sidecar_lang: str = ""
    base_score: float = 0.0

    @property
    def effective_text(self) -> str:
        return (self.sidecar_text or self.analysis.transcript or "").strip()

    @property
    def effective_lang(self) -> str:
        return (self.sidecar_lang or self.analysis.language or "").strip()

    @property
    def emotion_bucket(self) -> str:
        emo = (self.analysis.emotion or "unknown").strip().lower()
        event = (self.analysis.audio_event or "").strip().lower()
        if event in {"laughter", "crying"} and emo in {"unknown", "neutral", "happy", "sad"}:
            return f"{emo}:{event}"
        return emo or "unknown"


def _score_candidate(
    analysis: VoiceEmotionAnalysis,
    *,
    effective_text: str,
) -> float | None:
    dur = float(analysis.duration_seconds)
    prosody = analysis.prosody
    if prosody is not None and (
        prosody.rms_dbfs < -42.0
        or prosody.clip_ratio > 0.02
        or prosody.voiced_ratio < 0.20
    ):
        return None
    event = (analysis.audio_event or "").strip().lower()
    if event in {"bgm", "applause"} and (
        not effective_text or is_hallucinated_transcript(effective_text)
    ):
        return None
    if effective_text and is_hallucinated_transcript(effective_text):
        return None
    if not effective_text and (prosody is None or prosody.voiced_ratio < 0.35):
        return None

    # Duration score peaking around 4.5-7.5s.
    if 4.5 <= dur <= 7.5:
        dur_pts = 35.0
    elif dur < 4.5:
        dur_pts = 18.0 + 17.0 * max(0.0, (dur - REF_MIN_SECONDS) / 1.5)
    else:
        dur_pts = 20.0 + 15.0 * max(0.0, (REF_MAX_SECONDS - dur) / 2.5)

    # Acoustic clarity + edge silence + emotion confidence.
    acoust_pts = 10.0
    if prosody is not None:
        rms_pts = max(2.0, 12.0 - abs(prosody.rms_dbfs - (-18.0)) * 0.6)
        voiced_pts = 8.0 if 0.45 <= prosody.voiced_ratio <= 0.90 else 4.0
        edge_quiet = (
            prosody.edge_rms_dbfs <= prosody.rms_dbfs - 8.0
            or prosody.edge_rms_dbfs <= -35.0
        )
        edge_pts = 8.0 if edge_quiet else 3.0
        acoust_pts = rms_pts + voiced_pts + edge_pts

    conf_pts = float(analysis.emotion_confidence) * 15.0
    text_pts = 8.0 if effective_text else 0.0
    return round(dur_pts + acoust_pts + conf_pts + text_pts, 3)


def _prosody_vector(candidate: AnalyzedVoiceCandidate) -> tuple[float, float, float, float]:
    p = candidate.analysis.prosody
    if p is None:
        return (0.0, 0.0, 0.0, 0.0)
    return (
        p.rms_dbfs / 12.0,
        (p.pitch_hz_median or 200.0) / 80.0,
        (p.pitch_hz_std or 20.0) / 30.0,
        p.energy_dynamic_range_db / 8.0,
    )


def _prosody_distance(a: AnalyzedVoiceCandidate, b: AnalyzedVoiceCandidate) -> float:
    va = _prosody_vector(a)
    vb = _prosody_vector(b)
    return math.sqrt(sum((x - y) ** 2 for x, y in zip(va, vb)))


def select_diverse_emotion_candidates(
    analyzed_clips: Sequence[AnalyzedVoiceCandidate],
    *,
    max_count: int = 8,
) -> list[AnalyzedVoiceCandidate]:
    """Select up to ``max_count`` clean clips maximizing emotion and prosody diversity."""
    limit = max(1, min(int(max_count), 32))
    eligible: list[AnalyzedVoiceCandidate] = []
    for cand in analyzed_clips:
        score = _score_candidate(cand.analysis, effective_text=cand.effective_text)
        if score is None:
            continue
        eligible.append(
            AnalyzedVoiceCandidate(
                path=cand.path,
                analysis=cand.analysis,
                sidecar_text=cand.sidecar_text,
                sidecar_lang=cand.sidecar_lang,
                base_score=score,
            )
        )
    if not eligible:
        return []

    by_bucket: dict[str, list[AnalyzedVoiceCandidate]] = {}
    for cand in eligible:
        by_bucket.setdefault(cand.emotion_bucket, []).append(cand)
    for bucket_items in by_bucket.values():
        bucket_items.sort(key=lambda c: (-c.base_score, c.path.name))

    # Round 1: pick highest-scoring clip from each distinct emotion bucket.
    ranked_buckets = sorted(
        by_bucket.items(),
        key=lambda kv: (-kv[1][0].base_score, kv[0] == "unknown", kv[0]),
    )
    selected: list[AnalyzedVoiceCandidate] = []
    selected_paths: set[Path] = set()
    for _bucket, items in ranked_buckets:
        if len(selected) >= limit:
            break
        top = items[0]
        selected.append(top)
        selected_paths.add(top.path)

    # Round 2: fill remaining slots by maximizing prosody contrast + quality.
    remaining = [cand for cand in eligible if cand.path not in selected_paths]
    while len(selected) < limit and remaining:
        bucket_counts: dict[str, int] = {}
        for item in selected:
            bucket_counts[item.emotion_bucket] = bucket_counts.get(item.emotion_bucket, 0) + 1

        def _marginal_value(cand: AnalyzedVoiceCandidate) -> tuple[float, str]:
            min_dist = min(_prosody_distance(cand, prev) for prev in selected)
            repeat_penalty = bucket_counts.get(cand.emotion_bucket, 0) * 12.0
            return (cand.base_score + min_dist * 15.0 - repeat_penalty, cand.path.name)

        best = max(remaining, key=lambda c: (_marginal_value(c)[0], c.path.name))
        selected.append(best)
        selected_paths.add(best.path)
        remaining.remove(best)

    return selected


__all__ = [
    "AnalyzedVoiceCandidate",
    "select_diverse_emotion_candidates",
]
