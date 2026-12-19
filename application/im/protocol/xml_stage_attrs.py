"""Buffer and attachment helpers for optional stage XML tags in IM video calls."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass, field, replace
from typing import Any


@dataclass(slots=True)
class PendingStageDirectives:
    """Tracks `<scene>` and `<leave>` tags emitted before or after `<say>` bubbles."""

    scene_sprite: str = ""
    scene_transition: str = ""
    leaves: list[str] = field(default_factory=list)

    def record_scene(self, attrs: dict[str, str]) -> None:
        sprite = (attrs.get("sprite") or attrs.get("bg") or attrs.get("id") or "").strip()
        transition = (attrs.get("transition") or attrs.get("effect") or "").strip()
        if sprite:
            self.scene_sprite = sprite
        if transition:
            self.scene_transition = transition

    def record_leave(
        self,
        attrs: dict[str, str],
        *,
        allowed_speakers: Sequence[str],
        match_speaker: Callable[[str, Sequence[str]], str],
    ) -> None:
        raw_name = (attrs.get("from") or attrs.get("char") or attrs.get("speaker") or attrs.get("name") or "").strip()
        if not raw_name:
            return
        matched = match_speaker(raw_name, allowed_speakers) or raw_name
        if matched and matched not in self.leaves:
            self.leaves.append(matched)

    def consume_for_say(self, attrs: dict[str, str]) -> dict[str, Any]:
        scene_sprite = self.scene_sprite
        scene_transition = self.scene_transition
        leaves = tuple(self.leaves)
        self.scene_sprite = ""
        self.scene_transition = ""
        self.leaves.clear()
        return {
            "sprite": (attrs.get("sprite") or attrs.get("expr") or attrs.get("expression") or "").strip(),
            "motion": (attrs.get("motion") or "").strip(),
            "effect": (attrs.get("effect") or "").strip(),
            "scene_sprite": scene_sprite,
            "scene_transition": scene_transition,
            "leave_speakers": leaves,
        }

    def flush_trailing_onto_last(self, items: list[Any]) -> None:
        if not items or not (self.scene_sprite or self.scene_transition or self.leaves):
            return
        last = items[-1]
        merged_leaves = tuple(dict.fromkeys([*getattr(last, "leave_speakers", ()), *self.leaves]))
        items[-1] = replace(
            last,
            scene_sprite=self.scene_sprite or getattr(last, "scene_sprite", ""),
            scene_transition=self.scene_transition or getattr(last, "scene_transition", ""),
            leave_speakers=merged_leaves,
        )
        self.scene_sprite = ""
        self.scene_transition = ""
        self.leaves.clear()


__all__ = ["PendingStageDirectives"]
