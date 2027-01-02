"""Application-facing helpers for pluggable LLM dialog output formats."""

from __future__ import annotations

from typing import Any

from ai.llm.formats import (
    get_dialog_format,
    is_builtin_dialog_format,
    registered_dialog_formats,
    resolve_dialog_format,
)
from ai.llm.template.core import PROMPT_CATALOG
from i18n import current_language
from sdk.adapters.dialog_format import (
    DEFAULT_DIALOG_FORMAT_ID,
    DialogFormatPromptContext,
    DialogOutfitHintContext,
)
from sdk.lang import normalize_lang


def normalize_output_format(
    value: object,
    *,
    default: str = DEFAULT_DIALOG_FORMAT_ID,
) -> str:
    """Return a registered dialog output format id, or `default` when blank/unknown."""
    candidate = str(value or "").strip().lower()
    if not candidate:
        return default
    if is_builtin_dialog_format(candidate) or get_dialog_format(candidate) is not None:
        return candidate
    return default


def resolve_outfit_format_hint(
    *,
    output_format: str,
    locale: str,
    media_selection_mode: str,
    auto_switch_enabled: bool,
    example_character: str = "",
    example_target_group: str = "",
    directed_lines: bool = False,
) -> tuple[str, str]:
    """Resolve outfit-switch instructions uniformly via DialogOutputFormat hooks."""
    fmt_id = str(output_format or DEFAULT_DIALOG_FORMAT_ID).strip().lower()
    fmt = resolve_dialog_format(fmt_id)
    resolved_locale = normalize_lang(locale)
    hint_ctx = DialogOutfitHintContext(
        locale=resolved_locale,
        media_selection_mode=media_selection_mode,
        auto_switch_enabled=bool(auto_switch_enabled),
        example_character=example_character,
        example_target_group=example_target_group,
        example_vibe=PROMPT_CATALOG.translate(
            "session.outfit_example_vibe",
            locale=resolved_locale,
        ),
        example_speech=PROMPT_CATALOG.translate(
            "session.outfit_example_speech",
            locale=resolved_locale,
        ),
        directed_lines=directed_lines,
    )
    hint = fmt.render_outfit_hint(hint_ctx)
    if hint is None and fmt.format_id != DEFAULT_DIALOG_FORMAT_ID:
        hint = resolve_dialog_format(DEFAULT_DIALOG_FORMAT_ID).render_outfit_hint(
            hint_ctx
        )
    if hint is None or not str(hint.rule_text or "").strip():
        return "", ""
    rule_text = hint.rule_text.strip()
    raw_example = str(hint.example_line or "").strip()
    if not raw_example:
        return rule_text, ""
    prefix = PROMPT_CATALOG.translate(
        "session.outfit_switch_example_prefix",
        locale=resolved_locale,
    )
    rendered_example = (
        raw_example
        if (not prefix or raw_example.startswith(prefix))
        else f"{prefix}{raw_example}"
    )
    return rule_text, rendered_example


def list_dialog_formats(*, locale: str | None = None) -> list[dict[str, Any]]:
    """Return UI-consumable descriptors for all registered dialog output formats."""
    resolved_locale = normalize_lang(locale or current_language())
    rows: list[dict[str, Any]] = []
    for fmt in registered_dialog_formats():
        label = ""
        render_label = getattr(fmt, "render_label", None)
        if callable(render_label):
            try:
                label = str(render_label(locale=resolved_locale) or "").strip()
            except TypeError:
                label = str(render_label() or "").strip()
        rows.append(
            {
                "id": fmt.format_id,
                "label": label or fmt.label or fmt.format_id,
                "builtin": is_builtin_dialog_format(fmt.format_id),
            }
        )
    return rows


_PURE_DIALOG_REQUIREMENT_IDS = frozenset({"r_format", "r_narration", "r_array"})


def render_pure_dialog_contract(
    output_format: str,
    *,
    locale: str | None = None,
) -> str | None:
    """Render minimal pure-dialogue contract for non-JSON dialog output formats."""
    resolved_id = normalize_output_format(output_format)
    if resolved_id == DEFAULT_DIALOG_FORMAT_ID:
        return None
    resolved_locale = normalize_lang(locale or current_language())
    fmt = resolve_dialog_format(resolved_id)
    prompt_ctx = DialogFormatPromptContext(
        locale=resolved_locale,
        has_real_background=False,
        use_cot=False,
        use_narration=True,
        use_stat=False,
        use_cg=False,
        use_choice=False,
        use_effect=False,
        use_llm_translation=False,
        uses_vibe=False,
        media_field="sprite",
        names="",
    )
    schema_hint = (
        fmt.render_schema_hint(
            media_field="sprite",
            translate_required=False,
            locale=resolved_locale,
            prompt_context=prompt_ctx,
        )
        or ""
    ).strip()
    if not schema_hint:
        return None
    reqs = sorted(
        (
            req
            for req in (fmt.render_requirements(prompt_ctx) or ())
            if req.enabled and req.id in _PURE_DIALOG_REQUIREMENT_IDS and str(req.text or "").strip()
        ),
        key=lambda item: item.order,
    )
    parts: list[str] = [schema_hint]
    if reqs:
        header = PROMPT_CATALOG.translate(
            "dialog.requirements_header",
            locale=resolved_locale,
        ).strip()
        req_block = "\n".join(str(req.text).strip() for req in reqs)
        parts.append(f"{header}\n{req_block}" if header else req_block)
    reminder = (fmt.render_format_reminder(locale=resolved_locale) or "").strip()
    if reminder:
        parts.append(reminder)
    return "\n\n".join(parts)
