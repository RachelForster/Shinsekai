"""Prompt for the per-turn stage director task that writes a CG's image prompt.

With the stage director on, the reply only describes the CG it wants in plain words. This
request turns that description into one image prompt for the text-to-image model, taking each
character's looks from their setting and what they wear now from the active outfit, so the
picture matches the cast. The answer feeds a downstream image model, so the prompt is locked to
English (``LOCKED_CONTRACT``); the three locales still carry the same keys.

Everything taken from the session (scene, settings, outfit names, dialogue) is untrusted text:
it only ever reaches the prompt through ``TextSection`` or ``json.dumps``.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
import json

from ai.llm.template.core import (
    I18nSection,
    PromptLanguagePolicy,
    PromptSpec,
    Section,
    TemplateContext,
    TextSection,
)

CG_PROMPT_LOCALE = "en"


@dataclass(frozen=True)
class CgCastEntry:
    """One character who may appear in the picture."""

    name: str
    setting: str = ""
    """The character's own description, where their looks are written."""
    outfit: str = ""
    """The outfit group the character wears now; empty when there is only one."""


@dataclass(frozen=True)
class CgPromptContext(TemplateContext):
    scene: str = ""
    """The reply's plain-words description of the picture."""
    cast: tuple[CgCastEntry, ...] = ()
    recent_dialogue: tuple[tuple[str, str], ...] = ()
    """``(speaker, text)``, oldest first; the user's own lines have the speaker ``"user"``."""


def _output_shape(ctx: CgPromptContext) -> str:
    return json.dumps({"prompt": ctx.tr("session.cg_prompt_output_hint")}, ensure_ascii=False)


def _cast_text(ctx: CgPromptContext) -> str:
    rows = []
    for entry in ctx.cast:
        row = {"name": entry.name}
        if entry.setting:
            row["setting"] = entry.setting
        if entry.outfit:
            row["outfit"] = entry.outfit
        rows.append(json.dumps(row, ensure_ascii=False))
    return "\n".join(rows)


def _recent_dialogue_text(ctx: CgPromptContext) -> str:
    return "\n".join(
        json.dumps({"speaker": speaker, "text": text}, ensure_ascii=False) for speaker, text in ctx.recent_dialogue
    )


def build_cg_prompt_system_section() -> Section[CgPromptContext]:
    return Section(
        "cg_prompt_system",
        separator="\n",
        children=(
            I18nSection("intro", priority=10, key="session.cg_prompt_system"),
            Section(
                "output",
                priority=20,
                separator=" ",
                children=(
                    I18nSection("lead", priority=10, key="session.cg_prompt_output"),
                    TextSection("shape", priority=20, text=_output_shape),
                ),
            ),
        ),
    )


def _block(section_id: str, priority: int, key: str, value: Callable[[CgPromptContext], str]) -> Section[CgPromptContext]:
    """The label, then the value on the lines below it."""
    return Section(
        section_id,
        priority=priority,
        separator="\n",
        children=(
            I18nSection("label", priority=10, key=key),
            TextSection("value", priority=20, text=value),
        ),
    )


class _CgPromptUserSection(Section[CgPromptContext]):
    def _resolve_children(self, context: CgPromptContext) -> tuple[Section[CgPromptContext], ...]:
        children: list[Section[CgPromptContext]] = []
        if context.recent_dialogue:
            children.append(_block("recent", 10, "session.cg_prompt_user_recent", _recent_dialogue_text))
        if context.cast:
            children.append(_block("cast", 20, "session.cg_prompt_user_cast", _cast_text))
        children.append(_block("scene", 30, "session.cg_prompt_user_scene", lambda ctx: ctx.scene))
        return tuple(children)


def build_cg_prompt_user_section() -> Section[CgPromptContext]:
    return _CgPromptUserSection("cg_prompt_user", separator="\n\n")


CG_PROMPT_SPEC: PromptSpec[CgPromptContext, CgPromptContext] = PromptSpec(
    id="session.cg_prompt",
    language_policy=PromptLanguagePolicy.LOCKED_CONTRACT,
    locked_locale=CG_PROMPT_LOCALE,
    system_builder=build_cg_prompt_system_section,
    user_builder=build_cg_prompt_user_section,
)


def render_cg_prompt_prompts(
    *,
    scene: str,
    cast: tuple[CgCastEntry, ...] = (),
    recent_dialogue: tuple[tuple[str, str], ...] = (),
) -> tuple[str, str]:
    """Render ``(system_prompt, user_prompt)`` for one CG's image-prompt request (always English)."""
    ctx = CgPromptContext(
        locale=CG_PROMPT_LOCALE,
        scene=str(scene or ""),
        cast=tuple(
            CgCastEntry(name=str(entry.name or ""), setting=str(entry.setting or ""), outfit=str(entry.outfit or ""))
            for entry in cast
        ),
        recent_dialogue=tuple((str(speaker), str(text)) for speaker, text in recent_dialogue),
    )
    return CG_PROMPT_SPEC.render_system(ctx), CG_PROMPT_SPEC.render_user(ctx)


__all__ = [
    "CG_PROMPT_LOCALE",
    "CG_PROMPT_SPEC",
    "CgCastEntry",
    "CgPromptContext",
    "build_cg_prompt_system_section",
    "build_cg_prompt_user_section",
    "render_cg_prompt_prompts",
]
