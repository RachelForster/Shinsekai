"""Streaming and resilient JSON/text parsers for local perception outputs."""

from __future__ import annotations

import json
import re
from typing import Any

from core.perception.models import (
    PerceptionDigestResult,
    ReflexDecision,
    normalize_scene_mood,
    normalize_scene_type,
    normalize_visual_change,
)
from core.perception.strategies.vlm_perception import (
    DEFAULT_IMPORTANCE_SALIENCE_MAP,
    VlmPerceptionStrategy,
)

_REFLEX_OBJECT_RE = re.compile(r'"reflex"\s*:\s*(\{[^{}]*\})', re.DOTALL)
_CODE_FENCE_RE = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)
_STYLE_PREFIX_RE = re.compile(r"^(?:说话风格|说话口吻|口吻|语气|风格)[：:\s]*")
_SUMMARY_PREFIX_RE = re.compile(r"^(?:分段纪要|前情纪要|摘要|总结)[：:\s]*")

DEFAULT_VOICE_STYLE = "自然简短"


class InvalidPerceptionDecision(ValueError):
    """The model replied without a recognizable scene decision."""


def sanitize_voice_style(raw_text: str, *, character_name: str = "") -> str:
    """Clean model-extracted speaking style, stripping character name and noisy wrappers."""
    cleaned = _CODE_FENCE_RE.sub("", str(raw_text or "").strip())
    cleaned = cleaned.splitlines()[0].strip() if cleaned else ""
    cleaned = _STYLE_PREFIX_RE.sub("", cleaned).strip(" \"'“”‘’。！!；;，,")
    if character_name:
        cleaned = cleaned.replace(character_name.strip(), "").strip(" 、，,")
    if not cleaned or len(cleaned) > 30 or "{" in cleaned or "}" in cleaned:
        return DEFAULT_VOICE_STYLE
    return cleaned


def sanitize_episode_summary(raw_text: str) -> str:
    cleaned = _CODE_FENCE_RE.sub("", str(raw_text or "").strip())
    cleaned = " ".join(line.strip() for line in cleaned.splitlines() if line.strip())
    cleaned = _SUMMARY_PREFIX_RE.sub("", cleaned).strip()
    return cleaned[:200]


def try_extract_early_reflex(partial_text: str) -> ReflexDecision | None:
    """Extract `ReflexDecision` as soon as the `"reflex":{...}` object closes."""
    if not partial_text:
        return None
    match = _REFLEX_OBJECT_RE.search(partial_text)
    if match is None:
        return None
    try:
        raw_obj = json.loads(match.group(1))
    except json.JSONDecodeError:
        return None
    if not isinstance(raw_obj, dict):
        return None
    return ReflexDecision.from_mapping(raw_obj)


def parse_perception_decision_json(
    raw_text: str,
    *,
    game: str = "",
    latency_ms: float = 0.0,
    vlm_strategy: VlmPerceptionStrategy | None = None,
) -> PerceptionDigestResult:
    """Parse complete model JSON output with resilient regex fallback and optional S3 normalizer."""
    cleaned = _CODE_FENCE_RE.sub("", str(raw_text or "").strip()).strip()
    if not cleaned:
        raise InvalidPerceptionDecision("Visual model returned an empty response")

    start = cleaned.find("{")
    end = cleaned.rfind("}")
    candidate = cleaned[start : end + 1] if (start != -1 and end > start) else cleaned

    parsed: dict[str, Any] | None = None
    try:
        obj = json.loads(candidate)
        if isinstance(obj, dict):
            parsed = obj
    except json.JSONDecodeError:
        parsed = None

    if parsed is None:
        early = try_extract_early_reflex(cleaned) or ReflexDecision()
        scene_match = re.search(r'"scene"\s*:\s*"([^"]*)"', cleaned)
        mood_match = re.search(r'"mood"\s*:\s*"([^"]*)"', cleaned)
        change_match = re.search(r'"(?:visual_change|change)"\s*:\s*"([^"]*)"', cleaned)
        salience_match = re.search(r'"salience"\s*:\s*([0-9]*\.?[0-9]+)', cleaned)
        importance_match = re.search(r'"importance"\s*:\s*"([^"]*)"', cleaned)
        busy_match = re.search(r'"player_busy"\s*:\s*(true|false)', cleaned, re.IGNORECASE)
        digest_match = re.search(r'"digest"\s*:\s*"([^"]*)"', cleaned)
        if salience_match:
            salience_val = float(salience_match.group(1))
        elif importance_match:
            imp_key = importance_match.group(1).strip().casefold()
            salience_val = DEFAULT_IMPORTANCE_SALIENCE_MAP.get(imp_key, 0.0)
        else:
            salience_val = 0.0
        busy_val = busy_match.group(1).lower() == "true" if busy_match else False
        digest_val = digest_match.group(1).strip() if digest_match else ""
        raw_change = change_match.group(1).strip() if change_match else ""
        visual_change = (
            normalize_visual_change(raw_change, has_digest=bool(digest_val))
            if raw_change
            else ""
        )
        if not digest_val and not early.act and raw_change.casefold() != "none":
            raise InvalidPerceptionDecision("Visual model returned no readable scene decision")
        return PerceptionDigestResult(
            reflex=early,
            salience=max(0.0, min(1.0, salience_val)),
            player_busy=busy_val,
            digest=digest_val[:160],
            game=game,
            latency_ms=latency_ms,
            scene=normalize_scene_type(scene_match.group(1) if scene_match else ""),
            mood=normalize_scene_mood(mood_match.group(1) if mood_match else ""),
            visual_change=visual_change,
        )

    raw_reflex = parsed.get("reflex")
    reflex = ReflexDecision.from_mapping(raw_reflex)
    fields = {**raw_reflex, **parsed} if isinstance(raw_reflex, dict) else parsed
    explicit_change = fields.get("visual_change", fields.get("change"))
    digest = str(fields.get("digest") or "").strip()[:160]
    explicit_none_change = isinstance(explicit_change, str) and explicit_change.strip().casefold() in {
        "none",
        "same",
        "unchanged",
        "static",
    }
    if not digest and not reflex.act:
        quiet = explicit_none_change or ("reflex" in parsed and raw_reflex is None)
        if isinstance(raw_reflex, dict):
            quiet = quiet or (
                raw_reflex.get("act") is False
                or ("sprite_id" in raw_reflex and raw_reflex["sprite_id"] is None)
            )
        if not quiet or (not explicit_none_change and not isinstance(fields.get("digest"), str)):
            raise InvalidPerceptionDecision("Visual model returned no readable scene decision")

    if vlm_strategy is not None:
        normalized = vlm_strategy.normalize_result(parsed, latency_ms=latency_ms, game=game)
        if not normalized.digest and not normalized.reflex.act and not (
            explicit_none_change and normalized.salience >= 0.5
        ):
            return PerceptionDigestResult(
                reflex=normalized.reflex,
                salience=0.0,
                player_busy=normalized.player_busy,
                digest="",
                game=normalized.game,
                latency_ms=normalized.latency_ms,
                scene=normalized.scene,
                mood=normalized.mood,
                visual_change=normalized.visual_change,
            )
        return normalized

    raw_imp = fields.get("importance")
    if "salience" in fields and fields.get("salience") is not None:
        try:
            salience = max(0.0, min(1.0, float(fields.get("salience", 0.0) or 0.0)))
        except (TypeError, ValueError):
            salience = 0.0
    elif isinstance(raw_imp, str) and raw_imp.strip().casefold() in DEFAULT_IMPORTANCE_SALIENCE_MAP:
        salience = DEFAULT_IMPORTANCE_SALIENCE_MAP[raw_imp.strip().casefold()]
    else:
        salience = 0.0
    player_busy = bool(fields.get("player_busy", False))
    scene = normalize_scene_type(fields.get("scene"))
    mood = normalize_scene_mood(fields.get("mood"))
    visual_change = (
        normalize_visual_change(explicit_change, has_digest=bool(digest))
        if explicit_change is not None and str(explicit_change).strip()
        else ""
    )

    if not digest and not reflex.act and not (explicit_none_change and salience >= 0.5):
        salience = 0.0

    return PerceptionDigestResult(
        reflex=reflex,
        salience=salience,
        player_busy=player_busy,
        digest=digest,
        game=game,
        latency_ms=latency_ms,
        scene=scene,
        mood=mood,
        visual_change=visual_change,
    )
